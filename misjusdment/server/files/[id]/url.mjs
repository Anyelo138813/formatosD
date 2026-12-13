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
    const expiresIn = optionalNumberEnv('SIGNED_URL_EXPIRATION_SECONDS', 900);
    const url = await getSignedUrl(
      getR2Client(),
      new GetObjectCommand({ Bucket: rows[0].bucket, Key: rows[0].object_key }),
      { expiresIn }
    );
    return json(response, 200, { ok: true, url, expiresIn, file: rows[0] });
  }, req, res);
}
