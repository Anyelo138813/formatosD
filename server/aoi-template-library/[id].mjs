import { asText, json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';

function getId(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  return decodeURIComponent(url.pathname.split('/').pop());
}

function normalizeModel(value) {
  return asText(value)?.toUpperCase().replace(/\s+/g, '') || null;
}

function baseModel(value) {
  return normalizeModel(value)?.replace(/\([^)]*\)/g, '') || null;
}

function validateUpdate(body, existing) {
  const model = asText(body.model ?? existing.model);
  return {
    line: asText(body.line ?? existing.line)?.toUpperCase(),
    template_name: asText(body.template_name ?? body.name ?? existing.template_name),
    model,
    model_normalized: normalizeModel(body.model_normalized ?? model),
    model_base_normalized: normalizeModel(body.model_base_normalized) || baseModel(model),
    bom: asText(body.bom ?? existing.bom),
    recipe_type: asText(body.recipe_type ?? existing.recipe_type),
    nation: asText(body.nation ?? body.destination ?? existing.nation),
    save_time_raw: asText(body.save_time_raw ?? existing.save_time_raw),
    last_used_time_raw: asText(body.last_used_time_raw ?? existing.last_used_time_raw),
    creation_time_raw: asText(body.creation_time_raw ?? existing.creation_time_raw),
    source_page: asText(body.source_page ?? existing.source_page)
  };
}

function templateRow(row) {
  return {
    id: row.id,
    line: row.line,
    template_name: row.template_name,
    model: row.model,
    model_normalized: row.model_normalized,
    model_base_normalized: row.model_base_normalized,
    bom: row.bom,
    recipe_type: row.recipe_type,
    nation: row.nation,
    save_time_raw: row.save_time_raw,
    last_used_time_raw: row.last_used_time_raw,
    creation_time_raw: row.creation_time_raw,
    source_page: row.source_page,
    source_sheet: row.source_sheet,
    source_row_number: row.source_row_number,
    updated_at: row.updated_at
  };
}

async function handlePut(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const current = await pool.query('select * from aoi_template_library where id::text = $1 and deleted_at is null limit 1', [id]);
  if (!current.rows[0]) return json(res, 404, { ok: false, message: 'AOI template not found' });
  const payload = validateUpdate(await readJson(req), current.rows[0]);
  if (!payload.line) throw new Error('line is required');
  if (!payload.model) throw new Error('model is required');
  if (!payload.template_name) throw new Error('template_name is required');
  const { rows } = await pool.query(
    `update aoi_template_library set
      line = $2,
      template_name = $3,
      model = $4,
      model_normalized = $5,
      model_base_normalized = $6,
      bom = $7,
      recipe_type = $8,
      nation = $9,
      save_time_raw = $10,
      last_used_time_raw = $11,
      creation_time_raw = $12,
      source_page = $13,
      updated_at = now()
     where id = $1
     returning *`,
    [
      current.rows[0].id,
      payload.line,
      payload.template_name,
      payload.model,
      payload.model_normalized,
      payload.model_base_normalized,
      payload.bom,
      payload.recipe_type,
      payload.nation,
      payload.save_time_raw,
      payload.last_used_time_raw,
      payload.creation_time_raw,
      payload.source_page
    ]
  );
  return json(res, 200, { ok: true, row: templateRow(rows[0]) });
}

async function handleDelete(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const id = getId(req);
  const { rows } = await pool.query(
    `update aoi_template_library
     set deleted_at = now(), updated_at = now()
     where id::text = $1 and deleted_at is null
     returning id, line, model, template_name`,
    [id]
  );
  if (!rows[0]) return json(res, 404, { ok: false, message: 'AOI template not found' });
  return json(res, 200, { ok: true, row: rows[0] });
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'PUT') return handlePut(request, response, pool);
    if (request.method === 'DELETE') return handleDelete(request, response, pool);
    return methodNotAllowed(response, ['PUT', 'DELETE']);
  }, req, res);
}
