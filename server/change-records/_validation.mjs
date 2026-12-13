import { asText, assertDate, assertLine, assertTime } from '../_utils.mjs';

export function validateChangeForUpdate(body, existing) {
  const changeDate = assertDate(String(body.change_date ?? body.fecha ?? existing.change_date).slice(0, 10), 'change_date');
  const changeTimeRaw = body.change_time ?? body.hora ?? existing.change_time;
  const lineRaw = body.line ?? body.linea ?? existing.line;
  const adjustments = Array.isArray(body.adjustments ?? body.ajustes ?? existing.adjustments)
    ? body.adjustments ?? body.ajustes ?? existing.adjustments
    : [];
  return {
    change_date: changeDate,
    change_time: changeTimeRaw ? assertTime(changeTimeRaw, 'change_time') : null,
    shift: asText(body.shift ?? body.turno ?? existing.shift),
    responsible: asText(body.responsible ?? body.responsable ?? existing.responsible),
    line: lineRaw ? assertLine(lineRaw) : null,
    internal_model: asText(body.internal_model ?? body.modeloInterno ?? existing.internal_model),
    external_model: asText(body.external_model ?? body.modeloExterno ?? existing.external_model),
    destination: asText(body.destination ?? body.destino ?? existing.destination),
    change_type: asText(body.change_type ?? body.tipoReporte ?? body.tipoCambio ?? existing.change_type),
    pfa_corrected: asText(body.pfa_corrected ?? body.pfaCorregido ?? existing.pfa_corrected),
    pfa_comment: asText(body.pfa_comment ?? body.comentarioPfa ?? existing.pfa_comment),
    template_object: asText(body.template_object ?? body.objetoTemplate ?? existing.template_object),
    exact_object: asText(body.exact_object ?? body.objetoExacto ?? existing.exact_object),
    detection_parameter: asText(body.detection_parameter ?? body.parametroDeteccion ?? existing.detection_parameter),
    adjustments,
    reason: asText(body.reason ?? body.motivo ?? existing.reason),
    action_taken: asText(body.action_taken ?? body.accionRealizada ?? existing.action_taken),
    expected_result: asText(body.expected_result ?? body.resultadoEsperado ?? existing.expected_result)
  };
}
