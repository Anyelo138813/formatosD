import { activePlan } from './storage.mjs';
import { json, methodNotAllowed, withApi } from '../_utils.mjs';

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'GET') return methodNotAllowed(response, ['GET']);
    const plan = await activePlan(pool);
    if (!plan) return json(response, 200, { ok: true, rows: [], source: 'neon-r2', metadata: { fileName: 'Production Plan' } });
    return json(response, 200, { ok: true, ...plan });
  }, req, res);
}
