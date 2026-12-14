import { activePlan } from './storage.mjs';
import { asText, json, methodNotAllowed, withApi } from '../_utils.mjs';

function normalizeModel(value) {
  return asText(value)?.toUpperCase().replace(/\s+/g, '') || '';
}

function baseModel(value) {
  return normalizeModel(value).replace(/\([^)]*\)/g, '');
}

function normalizeDestination(value) {
  return asText(value)?.toUpperCase() || '';
}

function normalizePlanLine(value) {
  const raw = asText(value)?.toUpperCase() || '';
  const match = raw.match(/^(?:MA|L)\s*0?(\d{1,2})$/);
  return match ? `L${Number(match[1])}` : raw;
}

function isComparableLine(value) {
  const match = normalizePlanLine(value).match(/^L(\d{1,2})$/);
  if (!match) return false;
  const number = Number(match[1]);
  return number >= 1 && number <= 13;
}

function dateKey(value) {
  if (!value) return '';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function normalizeRow(row) {
  const plannedStart = row.plannedStartTime || '';
  return {
    id: row.id,
    order_no: row.orderNo || row.rolling || '',
    base_plan_number: row.basePlanNumber || '',
    is_active: row.isActive !== false,
    line: row.line || '',
    template_line: normalizePlanLine(row.line),
    internal_model: row.internalModel || '',
    external_model: row.customerModel || '',
    destination: normalizeDestination(row.destination),
    production_date: row.productionDate || dateKey(plannedStart),
    planned_start_time: plannedStart,
    planned_end_time: row.plannedEndTime || '',
    plan_quantity: row.planQuantity ?? null
  };
}

function templateKey(line, model, destination) {
  return `${normalizePlanLine(line)}|${baseModel(model)}|${normalizeDestination(destination)}`;
}

async function fetchTemplates(pool) {
  const { rows } = await pool.query(
    `select id, line, template_name, model, model_normalized, model_base_normalized, nation, creation_time_raw, source_sheet, source_row_number
       from aoi_template_library
      where deleted_at is null`
  );
  const byKey = new Map();
  for (const row of rows) {
    const candidates = new Set([row.model, row.model_normalized, row.model_base_normalized].filter(Boolean));
    for (const candidate of candidates) {
      const key = templateKey(row.line, candidate, row.nation);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(row);
    }
  }
  return byKey;
}

function inDateRange(row, from, to) {
  const key = row.production_date || dateKey(row.planned_start_time);
  if (from && (!key || key < from)) return false;
  if (to && (!key || key > to)) return false;
  return true;
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'GET') return methodNotAllowed(response, ['GET']);
    const url = new URL(request.url, `http://${request.headers.host}`);
    const from = asText(url.searchParams.get('from'));
    const to = asText(url.searchParams.get('to'));
    const line = asText(url.searchParams.get('line'))?.toUpperCase();
    const status = asText(url.searchParams.get('status'))?.toLowerCase() || 'all';
    const activeOnly = url.searchParams.get('active') !== 'false';
    const limit = Math.min(Number(url.searchParams.get('limit')) || 5000, 10000);

    const [plan, templatesByKey] = await Promise.all([activePlan(pool), fetchTemplates(pool)]);
    let planRows = (plan?.rows || []).map(normalizeRow)
      .filter((row) => (row.internal_model || row.external_model || row.order_no) && isComparableLine(row.template_line));
    if (activeOnly) planRows = planRows.filter((row) => row.is_active);
    if (line) planRows = planRows.filter((row) => String(row.template_line || '').toUpperCase() === normalizePlanLine(line));
    planRows = planRows.slice(0, limit);

    let rows = planRows
      .filter((row) => inDateRange(row, from, to))
      .map((row) => {
        const key = templateKey(row.template_line, row.internal_model, row.destination);
        const matches = templatesByKey.get(key) || [];
        return {
          ...row,
          template_status: matches.length ? 'covered' : 'pending',
          template_count: matches.length,
          template_names: matches.map((item) => item.template_name).filter(Boolean),
          template_creation_times: matches.map((item) => item.creation_time_raw).filter(Boolean)
        };
      });

    if (status === 'covered') rows = rows.filter((row) => row.template_status === 'covered');
    if (status === 'pending') rows = rows.filter((row) => row.template_status === 'pending');

    rows.sort((a, b) => {
      const urgent = Number(a.template_status === 'covered') - Number(b.template_status === 'covered');
      if (urgent) return urgent;
      return String(a.planned_start_time || a.production_date || '').localeCompare(String(b.planned_start_time || b.production_date || ''))
        || String(a.template_line || a.line || '').localeCompare(String(b.template_line || b.line || ''))
        || String(a.internal_model || '').localeCompare(String(b.internal_model || ''));
    });

    const allCompared = planRows.filter((row) => inDateRange(row, from, to));
    const covered = allCompared.filter((row) => templatesByKey.has(templateKey(row.template_line, row.internal_model, row.destination))).length;
    const pending = allCompared.length - covered;
    const pendingCombos = new Set(allCompared
      .filter((row) => !templatesByKey.has(templateKey(row.template_line, row.internal_model, row.destination)))
      .map((row) => templateKey(row.template_line, row.internal_model, row.destination)));

    return json(response, 200, {
      ok: true,
      plan: {
        active: Boolean(plan),
        file_name: plan?.metadata?.fileName || '',
        version: plan?.metadata?.version || null,
        uploaded_at: plan?.metadata?.uploadedAt || null,
        source: plan?.source || 'neon-r2'
      },
      summary: { total: allCompared.length, covered, pending, pending_unique: pendingCombos.size },
      rows
    });
  }, req, res);
}
