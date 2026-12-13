import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getR2Client } from '../../lib/r2.mjs';
import { requiredEnv } from '../../lib/env.mjs';
import { asText, json, methodNotAllowed, requireMutationAuth, withApi } from '../_utils.mjs';

export default function handler(req, res) {
  return withApi(async (request, response) => {
    if (request.method !== 'DELETE') return methodNotAllowed(response, ['DELETE']);
    const auth = requireMutationAuth(request, response);
    if (auth) return auth;
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    const objectKey = asText(url.searchParams.get('path'));
    if (!objectKey || !objectKey.startsWith('material-delivery/')) return json(response, 400, { ok: false, message: 'Invalid file path' });
    await getR2Client().send(new DeleteObjectCommand({ Bucket: requiredEnv('R2_BUCKET_NAME'), Key: objectKey }));
    return json(response, 200, { ok: true, storage_bucket: 'r2', storage_path: objectKey });
  }, req, res);
}
