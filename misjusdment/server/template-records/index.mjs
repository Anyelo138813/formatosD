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

function templateRow(row, evidenceFiles = []) {
  return {
    id: row.id,
    record_id: row.record_id,
    template_date: row.template_date,
    template_time: row.template_time,
    shift: row.shift,
    responsible: row.responsible,
    line: row.line,
    internal_model: row.internal_model,
    external_model: row.external_model,
    destinations: row.destinations || [],
    required_objects: row.required_objects || [],
    optional_objects: row.optional_objects || [],
    general_comment: row.general_comment,
    source: row.source,
    created_at: row.created_at,
    updated_at: row.updated_at,
    evidence_count: Number(row.evidence_count || evidenceFiles.length || 0),
    evidence_files: evidenceFiles
  };
}

function validateTemplate(body) {
  const templateDate = assertDate(body.template_date || body.fecha, 'template_date');
  const timeRaw = body.template_time || body.hora;
  const lineRaw = body.line || body.linea;
  return {
    template_date: templateDate,
    template_time: timeRaw ? assertTime(timeRaw, 'template_time') : null,
    shift: asText(body.shift || body.turno),
    responsible: asText(body.responsible || body.responsable),
    line: lineRaw ? assertLine(lineRaw) : null,
    internal_model: asText(body.internal_model || body.modeloInterno),
    external_model: asText(body.external_model || body.modeloExterno),
    destinations: Array.isArray(body.destinations) ? body.destinations.map(asText).filter(Boolean) : [],
    required_objects: Array.isArray(body.required_objects) ? body.required_objects : [],
    optional_objects: Array.isArray(body.optional_objects) ? body.optional_objects : [],
    general_comment: asText(body.general_comment || body.comentario),
    source: asText(body.source) || 'web'
  };
}

function listQuery(query) {
  const where = ['tr.deleted_at is null'];
  const values = [];
  const add = (sql, value) => {
    values.push(value);
    where.push(sql.replace('?', `$${values.length}`));
  };
  if (query.get('from')) add('tr.template_date >= ?', query.get('from'));
  if (query.get('to')) add('tr.template_date <= ?', query.get('to'));
  if (query.get('shift')) add('tr.shift = ?', query.get('shift'));
  if (query.get('responsible')) add('tr.responsible = ?', query.get('responsible'));
  if (query.get('line')) add('tr.line = ?', query.get('line').toUpperCase());
  return { where, values };
}

async function handleGet(req, res, pool) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const { where, values } = listQuery(url.searchParams);
  const limit = Math.min(Number(url.searchParams.get('limit')) || 200, 1000);
  values.push(limit);
  const { rows } = await pool.query(
    `select tr.*,
       (
         select count(*)::int
         from evidence_files ef
         where ef.related_record_id = tr.id
           and ef.related_record_type = 'template_record'
           and ef.deleted_at is null
       ) as evidence_count
     from template_records tr
     where ${where.join(' and ')}
     order by tr.template_date desc, tr.template_time desc nulls last
     limit $${values.length}`,
    values
  );
  return json(res, 200, { ok: true, rows: rows.map((row) => templateRow(row)) });
}

async function handlePost(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const payload = validateTemplate(await readJson(req));
  const recordId = stableRecordId('TPL', [payload.template_date, payload.template_time, payload.line, payload.internal_model, Date.now()]);
  const { rows } = await pool.query(
    `insert into template_records (
      record_id, template_date, template_time, shift, responsible, line,
      internal_model, external_model, destinations, required_objects, optional_objects,
      general_comment, source
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    returning *`,
    [
      recordId,
      payload.template_date,
      payload.template_time,
      payload.shift,
      payload.responsible,
      payload.line,
      payload.internal_model,
      payload.external_model,
      JSON.stringify(payload.destinations),
      JSON.stringify(payload.required_objects),
      JSON.stringify(payload.optional_objects),
      payload.general_comment,
      payload.source
    ]
  );
  return json(res, 201, { ok: true, row: templateRow(rows[0]) });
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'GET') return handleGet(request, response, pool);
    if (request.method === 'POST') return handlePost(request, response, pool);
    return methodNotAllowed(response, ['GET', 'POST']);
  }, req, res);
}
