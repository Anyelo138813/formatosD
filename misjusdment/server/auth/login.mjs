import { entryPassword, json, readJson, sessionCookieValue, withApi } from '../_utils.mjs';

export default function handler(req, res) {
  return withApi(async (request, response) => {
    if (request.method !== 'POST') return json(response, 405, { ok: false, message: 'Method not allowed' });
    const expected = entryPassword();
    if (!expected) return json(response, 503, { ok: false, message: 'ENTRY_ACCESS_PASSWORD must be configured.' });
    const body = await readJson(request);
    if (String(body.password || '') !== expected) return json(response, 401, { ok: false, message: 'Unauthorized' });
    response.setHeader('Set-Cookie', `aoi_entry_session=${encodeURIComponent(sessionCookieValue())}; Path=/; SameSite=Lax; HttpOnly; Max-Age=43200`);
    return json(response, 200, { ok: true });
  }, req, res);
}

