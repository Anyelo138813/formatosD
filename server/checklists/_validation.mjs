import { asText, assertDate, assertLine, assertTime } from '../_utils.mjs';

export function validateChecklistUpdate(body, existing) {
  const checklistDate = assertDate(String(body.checklist_date ?? existing.checklist_date).slice(0, 10), 'checklist_date');
  const checklistTime = assertTime(body.checklist_time ?? existing.checklist_time, 'checklist_time');
  const shift = asText(body.shift ?? existing.shift);
  if (!shift) throw new Error('shift is required');
  const lines = Array.isArray(body.lines) ? body.lines : [];
  return {
    checklist_date: checklistDate,
    checklist_time: checklistTime,
    shift,
    responsible: asText(body.responsible ?? existing.responsible),
    general_comment: asText(body.general_comment ?? existing.general_comment),
    lines: lines.map((line) => ({
      line: assertLine(line.line || line.linea),
      status: asText(line.status || line.estado) || 'OK',
      review_date: line.review_date || line.fecha ? assertDate(line.review_date || line.fecha, 'review_date') : null,
      review_time: line.review_time || line.hora ? assertTime(line.review_time || line.hora, 'review_time') : null,
      comment: asText(line.comment || line.comentario)
    }))
  };
}
