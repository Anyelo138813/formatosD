import { asText, json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';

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
    imported_at: row.imported_at,
    updated_at: row.updated_at
  };
}

async function handleGet(req, res, pool) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const where = ['deleted_at is null'];
  const values = [];
  const q = asText(url.searchParams.get('q'))?.toLowerCase();
  const line = asText(url.searchParams.get('line'))?.toUpperCase();
  const model = asText(url.searchParams.get('model'))?.toUpperCase();
  const normalizedModel = normalizeModel(model);
  const name = asText(url.searchParams.get('name'))?.toLowerCase();
  const nation = asText(url.searchParams.get('nation'))?.toUpperCase();
  const creationTime = asText(url.searchParams.get('creation_time'));
  const limit = Math.min(Number(url.searchParams.get('limit')) || 500, 2000);

  if (line) {
    values.push(line);
    where.push(`upper(line) = $${values.length}`);
  }
  if (name) {
    values.push(name);
    where.push(`lower(coalesce(template_name,'')) = $${values.length}`);
  }
  if (nation) {
    values.push(nation);
    where.push(`upper(coalesce(nation,'')) = $${values.length}`);
  }
  if (creationTime) {
    values.push(creationTime);
    where.push(`coalesce(creation_time_raw,'') = $${values.length}`);
  }
  if (model) {
    values.push(model, normalizedModel, normalizedModel);
    where.push(`(
      upper(coalesce(model,'')) = $${values.length - 2}
      or model_normalized = $${values.length - 1}
      or model_base_normalized = $${values.length}
    )`);
  }
  if (q) {
    const pattern = `%${q}%`;
    values.push(pattern, pattern, pattern, pattern, pattern, pattern);
    where.push(`(
      lower(coalesce(line,'')) like $${values.length - 5}
      or lower(coalesce(template_name,'')) like $${values.length - 4}
      or lower(coalesce(model,'')) like $${values.length - 3}
      or lower(coalesce(model_normalized,'')) like $${values.length - 2}
      or lower(coalesce(model_base_normalized,'')) like $${values.length - 1}
      or lower(coalesce(nation,'')) like $${values.length}
    )`);
  }

  values.push(limit);
  const { rows } = await pool.query(
    `select *
     from aoi_template_library
     where ${where.join(' and ')}
     order by nullif(regexp_replace(line, '\\D', '', 'g'), '')::int nulls last,
       line, model_normalized nulls last, template_name nulls last
     limit $${values.length}`,
    values
  );
  const summary = await pool.query(
    `select count(*)::int as total,
       count(distinct line)::int as lines,
       count(distinct model_base_normalized)::int as models
     from aoi_template_library
     where deleted_at is null`
  );
  const filters = await pool.query(
    `select
       array_remove(array_agg(distinct line order by line), null) as lines,
       array_remove(array_agg(distinct model order by model), null) as models,
       array_remove(array_agg(distinct template_name order by template_name), null) as names,
       array_remove(array_agg(distinct nation order by nation), null) as nations,
       array_remove(array_agg(distinct creation_time_raw order by creation_time_raw), null) as creation_times
     from aoi_template_library
     where deleted_at is null`
  );
  return json(res, 200, { ok: true, summary: summary.rows[0], filters: filters.rows[0], rows: rows.map(templateRow) });
}

function normalizeModel(value) {
  return asText(value)?.toUpperCase().replace(/\s+/g, '') || null;
}

function baseModel(value) {
  return normalizeModel(value)?.replace(/\([^)]*\)/g, '') || null;
}

function validateTemplate(body) {
  const model = asText(body.model);
  const sourceRowNumber = Number(body.source_row_number) || Math.floor(Date.now() / 1000);
  return {
    line: asText(body.line)?.toUpperCase(),
    template_name: asText(body.template_name || body.name),
    model,
    model_normalized: normalizeModel(body.model_normalized || model),
    model_base_normalized: normalizeModel(body.model_base_normalized) || baseModel(model),
    bom: asText(body.bom),
    recipe_type: asText(body.recipe_type) || 'Whole',
    nation: asText(body.nation || body.destination),
    save_time_raw: asText(body.save_time_raw),
    last_used_time_raw: asText(body.last_used_time_raw),
    creation_time_raw: asText(body.creation_time_raw),
    source_page: asText(body.source_page),
    source_file: asText(body.source_file) || 'web',
    source_sheet: asText(body.source_sheet) || 'manual',
    source_row_number: sourceRowNumber > 2147483647 ? Math.floor(sourceRowNumber / 1000) : sourceRowNumber,
    source_row: body.source_row && typeof body.source_row === 'object' ? body.source_row : {}
  };
}

async function handlePost(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const payload = validateTemplate(await readJson(req));
  if (!payload.line) throw new Error('line is required');
  if (!payload.model) throw new Error('model is required');
  if (!payload.template_name) throw new Error('template_name is required');
  const { rows } = await pool.query(
    `insert into aoi_template_library (
      line, template_name, model, model_normalized, model_base_normalized, bom,
      recipe_type, nation, save_time_raw, last_used_time_raw, creation_time_raw,
      source_page, source_file, source_sheet, source_row_number, source_row
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
    on conflict (source_file, source_sheet, source_row_number) do update set
      line = excluded.line,
      template_name = excluded.template_name,
      model = excluded.model,
      model_normalized = excluded.model_normalized,
      model_base_normalized = excluded.model_base_normalized,
      bom = excluded.bom,
      recipe_type = excluded.recipe_type,
      nation = excluded.nation,
      save_time_raw = excluded.save_time_raw,
      last_used_time_raw = excluded.last_used_time_raw,
      creation_time_raw = excluded.creation_time_raw,
      source_page = excluded.source_page,
      source_row = excluded.source_row,
      deleted_at = null,
      updated_at = now()
    returning *`,
    [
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
      payload.source_page,
      payload.source_file,
      payload.source_sheet,
      payload.source_row_number,
      JSON.stringify(payload.source_row)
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
