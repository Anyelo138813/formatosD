import { asText, assertDate, assertLine, assertTime, json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';

function getId(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  return decodeURIComponent(url.pathname.split('/').pop());
}

async function fetchTemplate(pool, id) {
  const record = await pool.query('select * from template_records where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!record.rows[0]) return null;
  const files = await pool.query(
    `select * from evidence_files
     where related_record_id = $1 and related_record_type = 'template_record' and deleted_at is null
     order by created_at`,
    [record.rows[0].id]
  );
  return { ...record.rows[0], evidence_files: files.rows };
}

async function handleGet(req, res, pool) {
  const row = await fetchTemplate(pool, getId(req));
  if (!row) return json(res, 404, { ok: false, message: 'Template record not found' });
  return json(res, 200, { ok: true, row });
}

function validateTemplateUpdate(body, existing) {
  const dateRaw = body.template_date ?? body.fecha ?? existing.template_date;
  const timeRaw = body.template_time ?? body.hora ?? existing.template_time;
  const lineRaw = body.line ?? body.linea ?? existing.line;
  return {
    template_date: assertDate(String(dateRaw).slice(0, 10), 'template_date'),
    template_time: timeRaw ? assertTime(String(timeRaw).slice(0, 8), 'template_time') : null,
    shift: asText(body.shift ?? body.turno ?? existing.shift),
    responsible: asText(body.responsible ?? body.responsable ?? existing.responsible),
    line: lineRaw ? assertLine(lineRaw) : null,
    internal_model: asText(body.internal_model ?? body.modeloInterno ?? existing.internal_model),
    external_model: asText(body.external_model ?? body.modeloExterno ?? existing.external_model),
    destinations: Array.isArray(body.destinations ?? existing.destinations) ? body.destinations ?? existing.destinations : [],
    required_objects: Array.isArray(body.required_objects ?? existing.required_objects) ? body.required_objects ?? existing.required_objects : [],
    optional_objects: Array.isArray(body.optional_objects ?? existing.optional_objects) ? body.optional_objects ?? existing.optional_objects : [],
    general_comment: asText(body.general_comment ?? body.comentario ?? existing.general_comment)
  };
}

async function handlePut(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const current = await pool.query('select * from template_records where (id::text = $1 or record_id = $1) and deleted_at is null limit 1', [id]);
  if (!current.rows[0]) return json(res, 404, { ok: false, message: 'Template record not found' });
  const payload = validateTemplateUpdate(await readJson(req), current.rows[0]);
  const { rows } = await pool.query(
    `update template_records set
      template_date = $2,
      template_time = $3,
      shift = $4,
      responsible = $5,
      line = $6,
      internal_model = $7,
      external_model = $8,
      destinations = $9,
      required_objects = $10,
      optional_objects = $11,
      general_comment = $12,
      updated_at = now()
     where id = $1
     returning *`,
    [
      current.rows[0].id,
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
      payload.general_comment
    ]
  );
  return json(res, 200, { ok: true, row: rows[0] });
}

async function handleDelete(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const { rows } = await pool.query(
    `update template_records
     set deleted_at = now(), updated_at = now()
     where (id::text = $1 or record_id = $1) and deleted_at is null
     returning id, record_id`,
    [id]
  );
  if (!rows[0]) return json(res, 404, { ok: false, message: 'Template record not found' });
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
