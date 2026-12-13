import {
  asText,
  assertDate,
  assertLine,
  assertTime,
  json,
  methodNotAllowed,
  readJson,
  requireMutationAuth,
  stableRecordId,
  withApi
} from '../_utils.mjs';

function changeRow(row, evidenceFiles = []) {
  return {
    id: row.id,
    record_id: row.record_id,
    change_date: row.change_date,
    change_time: row.change_time,
    shift: row.shift,
    responsible: row.responsible,
    line: row.line,
    internal_model: row.internal_model,
    external_model: row.external_model,
    destination: row.destination,
    change_type: row.change_type,
    pfa_corrected: row.pfa_corrected,
    pfa_comment: row.pfa_comment,
    template_object: row.template_object,
    exact_object: row.exact_object,
    detection_parameter: row.detection_parameter,
    adjustments: row.adjustments || [],
    reason: row.reason,
    action_taken: row.action_taken,
    expected_result: row.expected_result,
    source: row.source,
    created_at: row.created_at,
    updated_at: row.updated_at,
    evidence_count: Number(row.evidence_count || evidenceFiles.length || 0),
    evidence_files: evidenceFiles
  };
}

function validateChange(body, existing = {}) {
  const changeDate = assertDate(body.change_date || body.fecha || existing.change_date, 'change_date');
  const changeTimeRaw = body.change_time || body.hora || existing.change_time;
  const changeTime = changeTimeRaw ? assertTime(changeTimeRaw, 'change_time') : null;
  const lineRaw = body.line || body.linea || existing.line;
  const line = lineRaw ? assertLine(lineRaw) : null;
  const adjustments = Array.isArray(body.adjustments || body.ajustes || existing.adjustments)
    ? body.adjustments || body.ajustes || existing.adjustments
    : [];
  return {
    change_date: changeDate,
    change_time: changeTime,
    shift: asText(body.shift || body.turno || existing.shift),
    responsible: asText(body.responsible || body.responsable || existing.responsible),
    line,
    internal_model: asText(body.internal_model || body.modeloInterno || existing.internal_model),
    external_model: asText(body.external_model || body.modeloExterno || existing.external_model),
    destination: asText(body.destination || body.destino || existing.destination),
    change_type: asText(body.change_type || body.tipoReporte || body.tipoCambio || existing.change_type),
    pfa_corrected: asText(body.pfa_corrected || body.pfaCorregido || existing.pfa_corrected),
    pfa_comment: asText(body.pfa_comment || body.comentarioPfa || existing.pfa_comment),
    template_object: asText(body.template_object || body.objetoTemplate || existing.template_object),
    exact_object: asText(body.exact_object || body.objetoExacto || existing.exact_object),
    detection_parameter: asText(body.detection_parameter || body.parametroDeteccion || existing.detection_parameter),
    adjustments,
    reason: asText(body.reason || body.motivo || existing.reason),
    action_taken: asText(body.action_taken || body.accionRealizada || existing.action_taken),
    expected_result: asText(body.expected_result || body.resultadoEsperado || existing.expected_result),
    source: asText(body.source || existing.source) || 'web'
  };
}

function listQuery(query) {
  const where = ['deleted_at is null'];
  const values = [];
  const add = (sql, value) => {
    values.push(value);
    where.push(sql.replace('?', `$${values.length}`));
  };
  if (query.get('from')) add('change_date >= ?', query.get('from'));
  if (query.get('to')) add('change_date <= ?', query.get('to'));
  if (query.get('shift')) add('shift = ?', query.get('shift'));
  if (query.get('responsible')) add('responsible = ?', query.get('responsible'));
  if (query.get('line')) add('line = ?', query.get('line').toUpperCase());
  return { where, values };
}

async function handleGet(req, res, pool) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const { where, values } = listQuery(url.searchParams);
  const limit = Math.min(Number(url.searchParams.get('limit')) || 200, 1000);
  values.push(limit);
  const { rows } = await pool.query(
    `select cr.*,
       (
         select count(*)::int
         from evidence_files ef
         where ef.related_record_id = cr.id
           and ef.related_record_type = 'change_record'
           and ef.deleted_at is null
       ) as evidence_count
     from change_records cr
     where ${where.join(' and ')}
     order by cr.change_date desc, cr.change_time desc nulls last
     limit $${values.length}`,
    values
  );
  return json(res, 200, { ok: true, rows: rows.map((row) => changeRow(row)) });
}

async function handlePost(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const payload = validateChange(await readJson(req));
  const recordId = stableRecordId('CHG', [payload.change_date, payload.change_time, payload.line, payload.responsible, Date.now()]);
  const { rows } = await pool.query(
    `insert into change_records (
      record_id, change_date, change_time, shift, responsible, line,
      internal_model, external_model, destination, change_type, pfa_corrected, pfa_comment,
      template_object, exact_object, detection_parameter, adjustments, reason, action_taken,
      expected_result, source
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
    returning *`,
    [
      recordId,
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
      payload.expected_result,
      payload.source
    ]
  );
  return json(res, 201, { ok: true, row: changeRow(rows[0]) });
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'GET') return handleGet(request, response, pool);
    if (request.method === 'POST') return handlePost(request, response, pool);
    return methodNotAllowed(response, ['GET', 'POST']);
  }, req, res);
}
