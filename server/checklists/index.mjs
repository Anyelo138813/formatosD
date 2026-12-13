import {
  asText,
  assertDate,
  assertLine,
  assertTime,
  json,
  methodNotAllowed,
  readJson,
  requireMutationAuth,
  stableRecordId,
  withApi
} from '../_utils.mjs';

function checklistRow(row, lines = []) {
  return {
    id: row.id,
    record_id: row.record_id,
    checklist_date: row.checklist_date,
    checklist_time: row.checklist_time,
    shift: row.shift,
    responsible: row.responsible,
    general_comment: row.general_comment,
    source: row.source,
    created_at: row.created_at,
    updated_at: row.updated_at,
    lines
  };
}

function validateChecklist(body) {
  const checklistDate = assertDate(body.checklist_date || body.fecha, 'checklist_date');
  const checklistTime = assertTime(body.checklist_time || body.hora, 'checklist_time');
  const shift = asText(body.shift || body.turno);
  if (!shift) throw new Error('shift is required');
  const responsible = asText(body.responsible || body.responsable);
  const lines = Array.isArray(body.lines) ? body.lines : [];
  const normalizedLines = lines.map((line) => ({
    line: assertLine(line.line || line.linea),
    status: asText(line.status || line.estado) || 'OK',
    review_date: line.review_date || line.fecha ? assertDate(line.review_date || line.fecha, 'review_date') : null,
    review_time: line.review_time || line.hora ? assertTime(line.review_time || line.hora, 'review_time') : null,
    comment: asText(line.comment || line.comentario)
  }));
  return {
    checklist_date: checklistDate,
    checklist_time: checklistTime,
    shift,
    responsible,
    general_comment: asText(body.general_comment || body.comentarioGeneral),
    source: asText(body.source) || 'web',
    lines: normalizedLines
  };
}

async function handleGet(req, res, pool) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const values = [];
  const where = ['c.deleted_at is null'];
  const add = (sql, value) => {
    values.push(value);
    where.push(sql.replace('?', `$${values.length}`));
  };
  if (url.searchParams.get('from')) add('c.checklist_date >= ?', url.searchParams.get('from'));
  if (url.searchParams.get('to')) add('c.checklist_date <= ?', url.searchParams.get('to'));
  if (url.searchParams.get('shift')) add('c.shift = ?', url.searchParams.get('shift'));
  if (url.searchParams.get('responsible')) add('c.responsible = ?', url.searchParams.get('responsible'));
  if (url.searchParams.get('line')) add('exists (select 1 from checklist_lines l where l.checklist_id = c.id and l.line = ?)', url.searchParams.get('line').toUpperCase());
  const limit = Math.min(Number(url.searchParams.get('limit')) || 200, 1000);
  values.push(limit);
  const { rows } = await pool.query(
    `select c.* from shift_checklists c
     where ${where.join(' and ')}
     order by c.checklist_date desc, c.checklist_time desc nulls last
     limit $${values.length}`,
    values
  );
  return json(res, 200, { ok: true, rows: rows.map((row) => checklistRow(row)) });
}

async function handlePost(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const payload = validateChecklist(await readJson(req));
  const recordId = stableRecordId('CHK', [payload.checklist_date, payload.checklist_time, payload.shift, payload.responsible]);
  const client = await pool.connect();
  try {
    await client.query('begin');
    const inserted = await client.query(
      `insert into shift_checklists (
        record_id, checklist_date, checklist_time, shift, responsible, general_comment, source
       ) values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (record_id) do nothing
       returning *`,
      [recordId, payload.checklist_date, payload.checklist_time, payload.shift, payload.responsible, payload.general_comment, payload.source]
    );
    if (!inserted.rows[0]) {
      await client.query('rollback');
      return json(res, 409, { ok: false, message: 'Duplicate checklist' });
    }
    const checklist = inserted.rows[0];
    const savedLines = [];
    for (const line of payload.lines) {
      const saved = await client.query(
        `insert into checklist_lines (checklist_id, line, status, review_date, review_time, comment)
         values ($1,$2,$3,$4,$5,$6)
         returning *`,
        [checklist.id, line.line, line.status, line.review_date, line.review_time, line.comment]
      );
      savedLines.push(saved.rows[0]);
    }
    await client.query('commit');
    return json(res, 201, { ok: true, row: checklistRow(checklist, savedLines) });
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'GET') return handleGet(request, response, pool);
    if (request.method === 'POST') return handlePost(request, response, pool);
    return methodNotAllowed(response, ['GET', 'POST']);
  }, req, res);
}
