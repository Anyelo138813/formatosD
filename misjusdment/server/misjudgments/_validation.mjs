import { asNumber, asText, assertDate, assertLine } from '../_utils.mjs';

export function validatePayloadForUpdate(body, existing = {}) {
  const periodType = asText(body.period_type ?? existing.period_type ?? 'daily');
  if (!['daily', 'weekly', 'monthly'].includes(periodType)) throw new Error('Invalid period_type');
  const line = assertLine(body.line ?? existing.line, { allowAll: true });
  const rawRecordDate = body.record_date ?? existing.record_date;
  const recordDate = rawRecordDate ? assertDate(String(rawRecordDate).slice(0, 10), 'record_date') : null;
  const periodLabel = asText(body.period_label ?? existing.period_label ?? recordDate);
  if (!periodLabel) throw new Error('period_label is required');

  const productionQuantity = asNumber(body.production_quantity ?? existing.production_quantity);
  const ngQuantity = asNumber(body.ng_quantity ?? existing.ng_quantity);
  const misjudgmentQuantity = asNumber(body.misjudgment_quantity ?? existing.misjudgment_quantity);
  const target = asNumber(body.target ?? existing.target);
  let misjudgmentRate = asNumber(body.misjudgment_rate ?? existing.misjudgment_rate);

  for (const [field, value] of Object.entries({ productionQuantity, ngQuantity, misjudgmentQuantity, target, misjudgmentRate })) {
    if (value !== null && value < 0) throw new Error(`${field} cannot be negative`);
  }
  if (productionQuantity !== null && misjudgmentQuantity !== null && misjudgmentQuantity > productionQuantity) {
    throw new Error('misjudgment_quantity cannot be greater than production_quantity');
  }
  if (misjudgmentRate === null && productionQuantity && misjudgmentQuantity !== null) {
    misjudgmentRate = Number(((misjudgmentQuantity / productionQuantity) * 100).toFixed(6));
  }

  return {
    record_date: recordDate,
    period_type: periodType,
    period_label: periodLabel,
    shift: asText(body.shift ?? existing.shift),
    line,
    metric_label: asText(body.metric_label ?? existing.metric_label) || 'NG Rate',
    internal_model: asText(body.internal_model ?? existing.internal_model),
    external_model: asText(body.external_model ?? existing.external_model),
    destination: asText(body.destination ?? existing.destination),
    production_quantity: productionQuantity,
    ng_quantity: ngQuantity,
    misjudgment_quantity: misjudgmentQuantity,
    misjudgment_rate: misjudgmentRate,
    target,
    responsible: asText(body.responsible ?? existing.responsible),
    comments: asText(body.comments ?? existing.comments)
  };
}
