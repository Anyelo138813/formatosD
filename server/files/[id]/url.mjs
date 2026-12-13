import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getR2Client } from '../../../lib/r2.mjs';
import { optionalNumberEnv } from '../../../lib/env.mjs';
import { json, methodNotAllowed, withApi } from '../../_utils.mjs';

function getId(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split('/').filter(Boolean);
  return decodeURIComponent(parts[parts.length - 2]);
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'GET') return methodNotAllowed(response, ['GET']);
    const id = getId(request);
    const { rows } = await pool.query('select * from evidence_files where id::text = $1 and deleted_at is null limit 1', [id]);
    if (!rows[0]) return json(response, 404, { ok: false, message: 'File not found' });
    // Serve export bytes from our own origin so browser downloads do not depend on R2 CORS.
    const download = new URL(request.url, `http://${request.headers.host}`).searchParams.get('download') === '1';
    if (download) {
      const object = await getR2Client().send(new GetObjectCommand({ Bucket: rows[0].bucket, Key: rows[0].object_key }));
      const bytes = await object.Body.transformToByteArray();
      response.statusCode = 200;
      response.setHeader('Content-Type', rows[0].mime_type || 'application/octet-stream');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Cache-Control', 'private, no-store');
      return response.end(Buffer.from(bytes));
    }
    const expiresIn = optionalNumberEnv('SIGNED_URL_EXPIRATION_SECONDS', 900);
    const url = await getSignedUrl(
      getR2Client(),
      new GetObjectCommand({ Bucket: rows[0].bucket, Key: rows[0].object_key }),
      { expiresIn }
    );
    return json(response, 200, { ok: true, url, expiresIn, file: rows[0] });
  }, req, res);
}
