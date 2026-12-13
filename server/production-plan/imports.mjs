import {
  applyImport,
  cancelImport,
  getImport,
  pendingImport,
  stageImport
} from './storage.mjs';
import { json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    if (request.method === 'GET') {
      const id = url.searchParams.get('id');
      const report = id ? await getImport(pool, id) : await pendingImport(pool);
      if (!report) return json(response, 200, { ok: true, import: null });
      return json(response, 200, { ok: true, import: report, ...report });
    }
    if (request.method !== 'POST') return methodNotAllowed(response, ['GET', 'POST']);
    if (requireMutationAuth(request, response)) return;
    const body = await readJson(request);
    const id = url.searchParams.get('id') || body.id;
    if (body.action === 'apply') return json(response, 200, { ok: true, ...(await applyImport(pool, id)) });
    if (body.action === 'cancel') return json(response, 200, { ok: true, ...(await cancelImport(pool, id)) });
    return json(response, 200, { ok: true, ...(await stageImport(request, pool, body)) });
  }, req, res);
}
