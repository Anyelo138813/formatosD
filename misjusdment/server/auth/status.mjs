import { hasValidSessionCookie, json, withApi } from '../_utils.mjs';

export default function handler(req, res) {
  return withApi(async (request, response) => {
    if (request.method !== 'GET') return json(response, 405, { ok: false, message: 'Method not allowed' });
    return json(response, 200, { ok: true, authenticated: hasValidSessionCookie(request) });
  }, req, res);
}

