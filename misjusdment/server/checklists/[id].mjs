import {
  json,
  methodNotAllowed,
  readJson,
  requireMutationAuth,
  withApi
} from '../_utils.mjs';
import { validateChecklistUpdate } from './_validation.mjs';

function getId(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  return decodeURIComponent(url.pathname.split('/').pop());
}

async function fetchChecklist(pool, id) {
  const checklist = await pool.query('select * from shift_checklists where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!checklist.rows[0]) return null;
  const lines = await pool.query(`select * from checklist_lines where checklist_id = $1 order by substring(line from 2)::int`, [checklist.rows[0].id]);
  const files = await pool.query(
    `select * from evidence_files
     where related_record_id = $1 and related_record_type = 'checklist_line' and deleted_at is null
     order by created_at`,
    [checklist.rows[0].id]
  );
  return { ...checklist.rows[0], lines: lines.rows, evidence_files: files.rows };
}

async function handleGet(req, res, pool) {
  const row = await fetchChecklist(pool, getId(req));
  if (!row) return json(res, 404, { ok: false, message: 'Checklist not found' });
  return json(res, 200, { ok: true, row });
}

async function handlePut(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const current = await pool.query('select * from shift_checklists where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!current.rows[0]) return json(res, 404, { ok: false, message: 'Checklist not found' });
  const payload = validateChecklistUpdate(await readJson(req), current.rows[0]);
  const client = await pool.connect();
  try {
    await client.query('begin');
    const updated = await client.query(
      `update shift_checklists set
        checklist_date = $2,
        checklist_time = $3,
        shift = $4,
        responsible = $5,
        general_comment = $6,
        updated_at = now()
       where id = $1
       returning *`,
      [current.rows[0].id, payload.checklist_date, payload.checklist_time, payload.shift, payload.responsible, payload.general_comment]
    );
    for (const line of payload.lines) {
      const existingLine = await client.query(
        'select review_date, review_time from checklist_lines where checklist_id = $1 and line = $2 limit 1',
        [current.rows[0].id, line.line]
      );
      const preservedDate = existingLine.rows[0]?.review_date ? String(existingLine.rows[0].review_date).slice(0, 10) : line.review_date;
      const preservedTime = existingLine.rows[0]?.review_time ? String(existingLine.rows[0].review_time).slice(0, 5) : line.review_time;
      await client.query(
        `insert into checklist_lines (checklist_id, line, status, review_date, review_time, comment)
         values ($1,$2,$3,$4,$5,$6)
         on conflict (checklist_id, line) do update set
           status = excluded.status,
           review_date = excluded.review_date,
           review_time = excluded.review_time,
           comment = excluded.comment,
           updated_at = now()`,
        [current.rows[0].id, line.line, line.status, preservedDate, preservedTime, line.comment]
      );
    }
    await client.query('commit');
    const lines = await pool.query(`select * from checklist_lines where checklist_id = $1 order by substring(line from 2)::int`, [current.rows[0].id]);
    return json(res, 200, { ok: true, row: { ...updated.rows[0], lines: lines.rows } });
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

async function handleDelete(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const { rows } = await pool.query(
    `update shift_checklists
     set deleted_at = now(), updated_at = now()
     where (id::text = $1 or record_id = $1) and deleted_at is null
     returning id, record_id`,
    [id]
  );
  if (!rows[0]) return json(res, 404, { ok: false, message: 'Checklist not found' });
  return json(res, 200, { ok: true, row: rows[0] });
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'GET') return handleGet(request, response, pool);
    if (request.method === 'PUT') return handlePut(request, response, pool);
    if (request.method === 'DELETE') return handleDelete(request, response, pool);
    return methodNotAllowed(response, ['GET', 'PUT', 'DELETE']);
  }, req, res);
}
