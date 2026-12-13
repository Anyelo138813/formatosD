import { json, withApi } from '../_utils.mjs';

export default function handler(req, res) {
  return withApi(async (request, response) => {
    if (request.method !== 'POST') return json(response, 405, { ok: false, message: 'Method not allowed' });
    response.setHeader('Set-Cookie', 'aoi_entry_session=; Path=/; SameSite=Lax; HttpOnly; Max-Age=0');
    return json(response, 200, { ok: true });
  }, req, res);
}

