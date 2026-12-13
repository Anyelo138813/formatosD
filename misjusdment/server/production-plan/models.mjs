import { getSupabasePool } from '../../lib/supabase-db.mjs';
import { json, methodNotAllowed } from '../_utils.mjs';
import { loadEnvLocal } from '../../lib/load-env-local.mjs';

function tableName() {
  loadEnvLocal();
  const name = process.env.SUPABASE_PRODUCTION_TABLE || 'production_plan_effective';
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw new Error('Invalid SUPABASE_PRODUCTION_TABLE');
  return name;
}

function normalizeRow(row) {
  const data = row.effective_data || row.imported_data || {};
  return {
    id: row.id || row.lot_id,
    order_no: row.order_no || data.orderNo || '',
    base_plan_number: row.base_plan_number || data.basePlanNumber || '',
    is_active: row.is_active,
    line: data.line || '',
    internal_model: data.internalModel || data.fgModel || '',
    external_model: data.customerModel || data.fgModel || '',
    destination: data.destination || '',
    production_date: data.productionDate || '',
    eta: data.eta || '',
    otd: data.otd || '',
    brand: data.brand || '',
    customer: data.customer || '',
    plan_quantity: data.planQuantity ?? null,
    order_quantity: data.orderQty ?? null,
    material_code: data.materialCode || '',
    material_description: data.materialDescription || '',
    planned_start_time: data.plannedStartTime || '',
    planned_end_time: data.plannedEndTime || ''
  };
}

async function supabaseAuthToken() {
  loadEnvLocal();
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const email = process.env.AUTOLOGIN_EMAIL;
  const password = process.env.AUTOLOGIN_PASSWORD;
  if (!url || !key || !email || !password) throw new Error('Missing Supabase REST credentials');
  const response = await fetch(`${url.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: key,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email, password })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.access_token) throw new Error(result.error_description || result.msg || `Supabase auth HTTP ${response.status}`);
  return { url, key, token: result.access_token };
}

async function fetchViaRest(url, key, token, params) {
  const endpoint = new URL(`${url.replace(/\/$/, '')}/rest/v1/${tableName()}`);
  endpoint.searchParams.set('select', 'lot_id,order_no,base_plan_number,is_active,imported_data,effective_data');
  endpoint.searchParams.set('order', 'order_no.asc');
  endpoint.searchParams.set('limit', String(params.limit));
  if (params.activeOnly) endpoint.searchParams.set('is_active', 'eq.true');
  if (params.line) endpoint.searchParams.set('effective_data->>line', `eq.${params.line}`);
  const response = await fetch(endpoint, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${token}`
    }
  });
  const rows = await response.json().catch(() => []);
  if (!response.ok) throw new Error(rows.message || rows.msg || `Supabase REST HTTP ${response.status}`);
  let normalized = rows.map(normalizeRow).filter(row => row.internal_model || row.external_model || row.order_no);
  if (params.q) {
    normalized = normalized.filter(row => [row.internal_model, row.external_model, row.order_no, row.base_plan_number]
      .some(value => String(value || '').toLowerCase().includes(params.q)));
  }
  return normalized.slice(0, params.limit);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const line = (url.searchParams.get('line') || '').trim().toUpperCase();
    const activeOnly = url.searchParams.get('active') !== 'false';
    const limit = Math.min(Number(url.searchParams.get('limit')) || 500, 2000);
    const params = { q, line, activeOnly, limit };
    loadEnvLocal();
    if (!process.env.SUPABASE_DATABASE_URL && process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY) {
      const auth = await supabaseAuthToken();
      const models = await fetchViaRest(auth.url, auth.key, auth.token, params);
      return json(res, 200, { ok: true, source: 'supabase-rest', rows: models });
    }
    const where = [];
    const values = [];
    if (activeOnly) where.push('is_active is true');
    if (line) {
      values.push(line);
      where.push(`upper(effective_data->>'line') = $${values.length}`);
    }
    if (q) {
      values.push(`%${q}%`);
      where.push(`(
        lower(coalesce(effective_data->>'internalModel','')) like $${values.length}
        or lower(coalesce(effective_data->>'fgModel','')) like $${values.length}
        or lower(coalesce(effective_data->>'customerModel','')) like $${values.length}
        or lower(coalesce(order_no,'')) like $${values.length}
        or lower(coalesce(base_plan_number,'')) like $${values.length}
      )`);
    }
    values.push(limit);
    const sql = `select lot_id, order_no, base_plan_number, is_active, imported_data, effective_data
      from ${tableName()}
      ${where.length ? `where ${where.join(' and ')}` : ''}
      order by
        nullif(effective_data->>'productionDate','')::date nulls last,
        order_no
      limit $${values.length}`;
    const { rows } = await getSupabasePool().query(sql, values);
    const models = rows.map(normalizeRow).filter(row => row.internal_model || row.external_model || row.order_no);
    return json(res, 200, { ok: true, source: 'supabase-postgres', rows: models });
  } catch (error) {
    return json(res, 503, { ok: false, message: error.message });
  }
}
