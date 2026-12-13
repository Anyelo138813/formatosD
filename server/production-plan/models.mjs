import { activePlan } from './storage.mjs';
import { json, methodNotAllowed, withApi } from '../_utils.mjs';

function normalizeRow(row) {
  return {
    id: row.id,
    order_no: row.orderNo || row.rolling || '',
    base_plan_number: row.basePlanNumber || '',
    is_active: row.isActive !== false,
    line: row.line || '',
    internal_model: row.internalModel || '',
    external_model: row.customerModel || '',
    destination: row.destination || '',
    production_date: row.productionDate || '',
    eta: row.raw?.eta || '',
    otd: row.raw?.otd || '',
    brand: row.brand || '',
    customer: row.raw?.customer || '',
    plan_quantity: row.planQuantity ?? null,
    order_quantity: row.orderQty ?? null,
    material_code: row.materialCode || '',
    material_description: row.raw?.materialDescription || '',
    planned_start_time: row.plannedStartTime || '',
    planned_end_time: row.plannedEndTime || ''
  };
}

export default async function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'GET') return methodNotAllowed(response, ['GET']);
    const url = new URL(request.url, `http://${request.headers.host}`);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const line = (url.searchParams.get('line') || '').trim().toUpperCase();
    const activeOnly = url.searchParams.get('active') !== 'false';
    const limit = Math.min(Number(url.searchParams.get('limit')) || 500, 2000);
    const plan = await activePlan(pool);
    let rows = (plan?.rows || []).map(normalizeRow);
    if (activeOnly) rows = rows.filter((row) => row.is_active);
    if (line) rows = rows.filter((row) => String(row.line || '').toUpperCase() === line);
    if (q) {
      rows = rows.filter((row) => [row.internal_model, row.external_model, row.order_no, row.base_plan_number]
        .some((value) => String(value || '').toLowerCase().includes(q)));
    }
    return json(response, 200, { ok: true, source: 'neon-r2', rows: rows.slice(0, limit) });
  }, req, res);
}
