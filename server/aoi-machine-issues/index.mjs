import {
  asText,
  assertDate,
  json,
  methodNotAllowed,
  readJson,
  requireMutationAuth,
  stableRecordId,
  withApi
} from '../_utils.mjs';

function machineIssueRow(row, evidenceFiles = []) {
  return {
    id: row.id,
    record_id: row.record_id,
    issue_date: row.issue_date,
    line_station: row.line_station,
    model_reference: row.model_reference,
    component_name: row.component_name,
    software_version: row.software_version,
    issue_description: row.issue_description,
    reproduction_condition: row.reproduction_condition,
    vendor_request: row.vendor_request,
    impact_level: row.impact_level,
    status: row.status,
    responsible: row.responsible,
    comments: row.comments,
    source: row.source,
    source_row_id: row.source_row_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    evidence_count: Number(row.evidence_count || evidenceFiles.length || 0),
    evidence_files: evidenceFiles
  };
}

function validateIssue(body, existing = {}) {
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
    comments: asText(body.comments ?? body.comentarios ?? existing.comments),
    source: asText(body.source ?? existing.source) || 'web',
    source_row_id: asText(body.source_row_id ?? existing.source_row_id)
  };
}

function listQuery(query) {
  const where = ['mi.deleted_at is null'];
  const values = [];
  const add = (sql, value) => {
    values.push(value);
    where.push(sql.replace('?', `$${values.length}`));
  };
  if (query.get('from')) add('mi.issue_date >= ?', query.get('from'));
  if (query.get('to')) add('mi.issue_date <= ?', query.get('to'));
  if (query.get('line')) add('upper(mi.line_station) = ?', query.get('line').toUpperCase());
  if (query.get('status')) add('mi.status = ?', query.get('status'));
  if (query.get('impact')) add('mi.impact_level = ?', query.get('impact'));
  return { where, values };
}

async function handleGet(req, res, pool) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const { where, values } = listQuery(url.searchParams);
  const limit = Math.min(Number(url.searchParams.get('limit')) || 200, 1000);
  values.push(limit);
  const { rows } = await pool.query(
    `select mi.*,
       (
         select count(*)::int
         from evidence_files ef
         where ef.related_record_id = mi.id
           and ef.related_record_type = 'machine_issue'
           and ef.deleted_at is null
       ) as evidence_count
     from aoi_machine_issues mi
     where ${where.join(' and ')}
     order by mi.issue_date desc, mi.created_at desc
     limit $${values.length}`,
    values
  );
  return json(res, 200, { ok: true, rows: rows.map((row) => machineIssueRow(row)) });
}

async function handlePost(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const payload = validateIssue(await readJson(req));
  const recordId = stableRecordId('AOI-ISSUE', [payload.issue_date, payload.line_station, payload.model_reference, payload.component_name, payload.source_row_id || Date.now()]);
  const { rows } = await pool.query(
    `insert into aoi_machine_issues (
      record_id, issue_date, line_station, model_reference, component_name, software_version,
      issue_description, reproduction_condition, vendor_request, impact_level, status,
      responsible, comments, source, source_row_id
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
    on conflict (source, source_row_id) where deleted_at is null and source_row_id is not null
    do update set
      issue_date = excluded.issue_date,
      line_station = excluded.line_station,
      model_reference = excluded.model_reference,
      component_name = excluded.component_name,
      software_version = excluded.software_version,
      issue_description = excluded.issue_description,
      reproduction_condition = excluded.reproduction_condition,
      vendor_request = excluded.vendor_request,
      impact_level = excluded.impact_level,
      status = excluded.status,
      responsible = excluded.responsible,
      comments = excluded.comments,
      updated_at = now()
    returning *`,
    [
      recordId,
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
      payload.comments,
      payload.source,
      payload.source_row_id
    ]
  );
  return json(res, 201, { ok: true, row: machineIssueRow(rows[0]) });
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'GET') return handleGet(request, response, pool);
    if (request.method === 'POST') return handlePost(request, response, pool);
    return methodNotAllowed(response, ['GET', 'POST']);
  }, req, res);
}
