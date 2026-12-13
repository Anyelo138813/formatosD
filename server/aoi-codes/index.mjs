import { asText, json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';

function codeRow(row) {
  return {
    id: row.id,
    line: row.line,
    device_id: row.device_id,
    passcode: row.passcode,
    status: row.status,
    remote_status: row.remote_status,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function validateCode(body) {
  const line = asText(body.line || body.Line)?.toUpperCase();
  if (!line) throw new Error('line is required');
  return {
    line,
    device_id: asText(body.device_id || body.deviceId || body['Device ID']),
    passcode: asText(body.passcode || body.Passcode),
    status: asText(body.status || body.STATUS),
    remote_status: asText(body.remote_status || body.remoteStatus || body['STATUS REMOTO'])
  };
}

async function handleGet(req, res, pool) {
  const { rows } = await pool.query(
    `select * from aoi_codes
     where deleted_at is null
     order by nullif(regexp_replace(line, '\\D', '', 'g'), '')::int nulls last, line`
  );
  return json(res, 200, { ok: true, rows: rows.map(codeRow) });
}

async function handlePost(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const payload = validateCode(await readJson(req));
  const { rows } = await pool.query(
    `insert into aoi_codes (line, device_id, passcode, status, remote_status)
     values ($1,$2,$3,$4,$5)
     on conflict (line) do update set
       device_id = excluded.device_id,
       passcode = excluded.passcode,
       status = excluded.status,
       remote_status = excluded.remote_status,
       deleted_at = null,
       updated_at = now()
     returning *`,
    [payload.line, payload.device_id, payload.passcode, payload.status, payload.remote_status]
  );
  return json(res, 201, { ok: true, row: codeRow(rows[0]) });
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'GET') return handleGet(request, response, pool);
    if (request.method === 'POST') return handlePost(request, response, pool);
    return methodNotAllowed(response, ['GET', 'POST']);
  }, req, res);
}
