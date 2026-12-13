import { retireAdjustment, saveAdjustment } from './storage.mjs';
import { json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'POST') return methodNotAllowed(response, ['POST']);
    if (requireMutationAuth(request, response)) return;
    const body = await readJson(request);
    if (body.action === 'retire') {
      const row = await retireAdjustment(pool, body.rowId, body.fieldName);
      return json(response, 200, { ok: true, row });
    }
    const row = await saveAdjustment(pool, body.rowId, body.fieldName, body.adjustedValue, body.reason);
    return json(response, 200, { ok: true, row });
  }, req, res);
}
