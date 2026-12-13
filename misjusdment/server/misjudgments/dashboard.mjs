import { json, methodNotAllowed, withApi } from '../_utils.mjs';
import { readWorkbookAllLine } from './_workbook-all.mjs';

function lineLooksSparse(line, referenceCount) {
  if (!line?.dates?.length) return true;
  if (referenceCount && line.dates.length < Math.max(2, Math.floor(referenceCount * 0.5))) return true;
  const values = line.data || [];
  const usefulValues = values.filter(value => Number.isFinite(Number(value)) && Number(value) !== 0);
  return line.dates.length <= 1 && usefulValues.length === 0;
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'GET') return methodNotAllowed(response, ['GET']);
    const url = new URL(request.url, `http://${request.headers.host}`);
    const periodType = url.searchParams.get('period_type') || 'daily';
    if (!['daily', 'weekly', 'monthly'].includes(periodType)) return json(response, 400, { ok: false, message: 'Invalid period_type' });
    const params = [periodType];
    const where = ['period_type = $1', 'deleted_at is null'];
    if (url.searchParams.get('from')) {
      params.push(url.searchParams.get('from'));
      where.push(`record_date >= $${params.length}`);
    }
    if (url.searchParams.get('to')) {
      params.push(url.searchParams.get('to'));
      where.push(`record_date <= $${params.length}`);
    }
    const { rows } = await pool.query(
      `select line, period_label, record_date, misjudgment_rate, target, metric_label
       from (
         select distinct on (line, period_label)
           line,
           period_label,
           record_date,
           misjudgment_rate,
           target,
           metric_label,
           source,
           updated_at,
           created_at
         from misjudgment_records
         where ${where.join(' and ')}
         order by
           line,
           period_label,
           (misjudgment_rate is not null) desc,
           (source = 'web') desc,
           updated_at desc,
           created_at desc
       ) deduped
       order by
         case when line = 'ALL' then 14 else substring(line from 2)::int end,
         record_date nulls last,
         period_label`,
      params
    );
    const lines = {};
    for (const row of rows) {
      lines[row.line] ||= { target: row.target === null ? null : Number(row.target), data: [], dates: [] };
      lines[row.line].dates.push(row.period_label);
      lines[row.line].data.push(row.misjudgment_rate === null ? null : Number(row.misjudgment_rate));
    }
    const referenceCount = Math.max(0, ...Object.entries(lines).filter(([line]) => line !== 'ALL').map(([, line]) => line.dates.length));
    const workbookAll = readWorkbookAllLine(periodType);
    if (workbookAll?.dates?.length && (!lines.ALL || lineLooksSparse(lines.ALL, referenceCount))) lines.ALL = workbookAll;
    return json(response, 200, { ok: true, period_type: periodType, lines });
  }, req, res);
}
