import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getR2Client } from '../../lib/r2.mjs';
import { optionalNumberEnv, requiredEnv } from '../../lib/env.mjs';
import { asText, json, methodNotAllowed, withApi } from '../_utils.mjs';

export default function handler(req, res) {
  return withApi(async (request, response) => {
    if (request.method !== 'GET') return methodNotAllowed(response, ['GET']);
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    const objectKey = asText(url.searchParams.get('path'));
    if (!objectKey || !objectKey.startsWith('material-delivery/')) return json(response, 400, { ok: false, message: 'Invalid file path' });
    const expiresIn = optionalNumberEnv('SIGNED_URL_EXPIRATION_SECONDS', 900);
    const signedUrl = await getSignedUrl(
      getR2Client(),
      new GetObjectCommand({ Bucket: requiredEnv('R2_BUCKET_NAME'), Key: objectKey }),
      { expiresIn }
    );
    return json(response, 200, { ok: true, url: signedUrl, expiresIn });
  }, req, res);
}
