import { json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';
import { validateChangeForUpdate } from './_validation.mjs';

function getId(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  return decodeURIComponent(url.pathname.split('/').pop());
}

async function fetchChange(pool, id) {
  const change = await pool.query('select * from change_records where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!change.rows[0]) return null;
  const files = await pool.query(
    `select * from evidence_files
     where related_record_id = $1 and related_record_type = 'change_record' and deleted_at is null
     order by created_at`,
    [change.rows[0].id]
  );
  return { ...change.rows[0], evidence_files: files.rows };
}

async function handleGet(req, res, pool) {
  const row = await fetchChange(pool, getId(req));
  if (!row) return json(res, 404, { ok: false, message: 'Change record not found' });
  return json(res, 200, { ok: true, row });
}

async function handlePut(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const current = await pool.query('select * from change_records where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!current.rows[0]) return json(res, 404, { ok: false, message: 'Change record not found' });
  const payload = validateChangeForUpdate(await readJson(req), current.rows[0]);
  const { rows } = await pool.query(
    `update change_records set
      change_date = $2,
      change_time = $3,
      shift = $4,
      responsible = $5,
      line = $6,
      internal_model = $7,
      external_model = $8,
      destination = $9,
      change_type = $10,
      pfa_corrected = $11,
      pfa_comment = $12,
      template_object = $13,
      exact_object = $14,
      detection_parameter = $15,
      adjustments = $16,
      reason = $17,
      action_taken = $18,
      expected_result = $19,
      updated_at = now()
     where id = $1
     returning *`,
    [
      current.rows[0].id,
      payload.change_date,
      payload.change_time,
      payload.shift,
      payload.responsible,
      payload.line,
      payload.internal_model,
      payload.external_model,
      payload.destination,
      payload.change_type,
      payload.pfa_corrected,
      payload.pfa_comment,
      payload.template_object,
      payload.exact_object,
      payload.detection_parameter,
      JSON.stringify(payload.adjustments),
      payload.reason,
      payload.action_taken,
      payload.expected_result
    ]
  );
  return json(res, 200, { ok: true, row: rows[0] });
}

async function handleDelete(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const { rows } = await pool.query(
    `update change_records
     set deleted_at = now(), updated_at = now()
     where (id::text = $1 or record_id = $1) and deleted_at is null
     returning id, record_id`,
    [id]
  );
  if (!rows[0]) return json(res, 404, { ok: false, message: 'Change record not found' });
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
