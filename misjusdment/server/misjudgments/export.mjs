import { json, methodNotAllowed, withApi } from '../_utils.mjs';

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const cleaned = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${cleaned.replace(/"/g, '""')}"`;
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'GET') return methodNotAllowed(response, ['GET']);
    const url = new URL(request.url, `http://${request.headers.host}`);
    const params = [];
    const where = ['deleted_at is null'];
    for (const [field, column] of [['period_type', 'period_type'], ['from', 'record_date >='], ['to', 'record_date <='], ['line', 'line']]) {
      const value = url.searchParams.get(field);
      if (!value) continue;
      params.push(field === 'line' ? value.toUpperCase() : value);
      where.push(field === 'from' || field === 'to' ? `${column} $${params.length}` : `${column} = $${params.length}`);
    }
    const { rows } = await pool.query(
      `select record_date, period_type, period_label, line, shift, metric_label, misjudgment_rate, target, responsible, comments
       from misjudgment_records
       where ${where.join(' and ')}
       order by record_date nulls last, period_type, line`,
      params
    );
    const header = ['record_date', 'period_type', 'period_label', 'line', 'shift', 'metric_label', 'misjudgment_rate', 'target', 'responsible', 'comments'];
    const csv = [header, ...rows.map((row) => header.map((field) => row[field]))]
      .map((line) => line.map(csvCell).join(','))
      .join('\n');
    response.statusCode = 200;
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', 'attachment; filename="misjudgments.csv"');
    response.end(csv);
  }, req, res);
}
