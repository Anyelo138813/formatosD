import { asText, assertDate, json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';

function getId(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  return decodeURIComponent(url.pathname.split('/').pop());
}

async function fetchIssue(pool, id) {
  const record = await pool.query('select * from aoi_machine_issues where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!record.rows[0]) return null;
  const files = await pool.query(
    `select * from evidence_files
     where related_record_id = $1 and related_record_type = 'machine_issue' and deleted_at is null
     order by created_at`,
    [record.rows[0].id]
  );
  return { ...record.rows[0], evidence_files: files.rows };
}

function validateUpdate(body, existing) {
  const dateRaw = body.issue_date ?? body.fecha ?? existing.issue_date;
  return {
    issue_date: assertDate(String(dateRaw || '').slice(0, 10), 'issue_date'),
    line_station: asText(body.line_station ?? body.linea ?? existing.line_station),
    model_reference: asText(body.model_reference ?? body.modelo ?? existing.model_reference),
    component_name: asText(body.component_name ?? body.componente ?? existing.component_name),
    software_version: asText(body.software_version ?? body.version ?? existing.software_version),
    issue_description: asText(body.issue_description ?? body.descripcion ?? existing.issue_description),
    reproduction_condition: asText(body.reproduction_condition ?? body.condicion ?? existing.reproduction_condition),
    vendor_request: asText(body.vendor_request ?? body.request ?? existing.vendor_request),
    impact_level: asText(body.impact_level ?? body.impacto ?? existing.impact_level),
    status: asText(body.status ?? existing.status) || 'Open',
    responsible: asText(body.responsible ?? body.responsable ?? existing.responsible),
    comments: asText(body.comments ?? body.comentarios ?? existing.comments)
  };
}

async function handleGet(req, res, pool) {
  const row = await fetchIssue(pool, getId(req));
  if (!row) return json(res, 404, { ok: false, message: 'AOI machine issue not found' });
  return json(res, 200, { ok: true, row });
}

async function handlePut(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const current = await pool.query('select * from aoi_machine_issues where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!current.rows[0]) return json(res, 404, { ok: false, message: 'AOI machine issue not found' });
  const payload = validateUpdate(await readJson(req), current.rows[0]);
  const { rows } = await pool.query(
    `update aoi_machine_issues set
      issue_date = $2,
      line_station = $3,
      model_reference = $4,
      component_name = $5,
      software_version = $6,
      issue_description = $7,
      reproduction_condition = $8,
      vendor_request = $9,
      impact_level = $10,
      status = $11,
      responsible = $12,
      comments = $13,
      updated_at = now()
     where id = $1
     returning *`,
    [
      current.rows[0].id,
      payload.issue_date,
      payload.line_station,
      payload.model_reference,
      payload.component_name,
      payload.software_version,
      payload.issue_description,
      payload.reproduction_condition,
      payload.vendor_request,
      payload.impact_level,
      payload.status,
      payload.responsible,
      payload.comments
    ]
  );
  return json(res, 200, { ok: true, row: rows[0] });
}

async function handleDelete(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const { rows } = await pool.query(
    `update aoi_machine_issues
     set deleted_at = now(), updated_at = now()
     where (id::text = $1 or record_id = $1) and deleted_at is null
     returning id, record_id`,
    [id]
  );
  if (!rows[0]) return json(res, 404, { ok: false, message: 'AOI machine issue not found' });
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
