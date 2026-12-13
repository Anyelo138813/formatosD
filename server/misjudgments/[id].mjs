import {
  asText,
  json,
  methodNotAllowed,
  publicMisjudgmentRow,
  readJson,
  requireMutationAuth,
  withApi
} from '../_utils.mjs';
import { validatePayloadForUpdate } from './_validation.mjs';

function getId(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  return decodeURIComponent(url.pathname.split('/').pop());
}

async function handleGet(req, res, pool) {
  const id = getId(req);
  const { rows } = await pool.query('select * from misjudgment_records where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!rows[0]) return json(res, 404, { ok: false, message: 'Record not found' });
  return json(res, 200, { ok: true, row: publicMisjudgmentRow(rows[0]) });
}

async function handlePut(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const current = await pool.query('select * from misjudgment_records where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!current.rows[0]) return json(res, 404, { ok: false, message: 'Record not found' });
  const payload = validatePayloadForUpdate(await readJson(req), current.rows[0]);
  const { rows } = await pool.query(
    `update misjudgment_records set
      record_date = $2,
      period_type = $3,
      period_label = $4,
      shift = $5,
      line = $6,
      metric_label = $7,
      internal_model = $8,
      external_model = $9,
      destination = $10,
      production_quantity = $11,
      ng_quantity = $12,
      misjudgment_quantity = $13,
      misjudgment_rate = $14,
      target = $15,
      responsible = $16,
      comments = $17,
      updated_at = now()
     where id = $1
     returning *`,
    [
      current.rows[0].id,
      payload.record_date,
      payload.period_type,
      payload.period_label,
      payload.shift,
      payload.line,
      payload.metric_label,
      payload.internal_model,
      payload.external_model,
      payload.destination,
      payload.production_quantity,
      payload.ng_quantity,
      payload.misjudgment_quantity,
      payload.misjudgment_rate,
      payload.target,
      payload.responsible,
      payload.comments
    ]
  );
  return json(res, 200, { ok: true, row: publicMisjudgmentRow(rows[0]) });
}

async function handleDelete(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const deletedBy = asText(new URL(req.url, `http://${req.headers.host}`).searchParams.get('by'));
  const { rows } = await pool.query(
    `update misjudgment_records
     set deleted_at = now(), comments = concat_ws(chr(10), comments, $2::text)
     where (id::text = $1 or record_id = $1) and deleted_at is null
     returning id, record_id`,
    [id, deletedBy ? `Deleted by ${deletedBy}` : 'Deleted logically']
  );
  if (!rows[0]) return json(res, 404, { ok: false, message: 'Record not found' });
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
