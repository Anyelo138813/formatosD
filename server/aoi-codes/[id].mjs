import { asText, json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';

function getId(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  return decodeURIComponent(url.pathname.split('/').pop());
}

function validateCode(body, existing = {}) {
  return {
    line: asText(body.line ?? existing.line)?.toUpperCase(),
    device_id: asText(body.device_id ?? body.deviceId ?? existing.device_id),
    passcode: asText(body.passcode ?? existing.passcode),
    status: asText(body.status ?? existing.status),
    remote_status: asText(body.remote_status ?? body.remoteStatus ?? existing.remote_status)
  };
}

async function handlePut(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const current = await pool.query('select * from aoi_codes where (id::text = $1 or line = upper($1)) and deleted_at is null limit 1', [id]);
  if (!current.rows[0]) return json(res, 404, { ok: false, message: 'AOI code not found' });
  const payload = validateCode(await readJson(req), current.rows[0]);
  const { rows } = await pool.query(
    `update aoi_codes set
      line = $2,
      device_id = $3,
      passcode = $4,
      status = $5,
      remote_status = $6,
      updated_at = now()
     where id = $1
     returning *`,
    [current.rows[0].id, payload.line, payload.device_id, payload.passcode, payload.status, payload.remote_status]
  );
  return json(res, 200, { ok: true, row: rows[0] });
}

async function handleDelete(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const { rows } = await pool.query(
    `update aoi_codes set deleted_at = now(), updated_at = now()
     where (id::text = $1 or line = upper($1)) and deleted_at is null
     returning id, line`,
    [id]
  );
  if (!rows[0]) return json(res, 404, { ok: false, message: 'AOI code not found' });
  return json(res, 200, { ok: true, row: rows[0] });
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'PUT') return handlePut(request, response, pool);
    if (request.method === 'DELETE') return handleDelete(request, response, pool);
    return methodNotAllowed(response, ['PUT', 'DELETE']);
  }, req, res);
}
