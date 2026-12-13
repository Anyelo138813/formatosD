import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getR2Client } from '../../lib/r2.mjs';
import { optionalNumberEnv } from '../../lib/env.mjs';
import { json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';
import { validateImagePayload } from './_file-utils.mjs';

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'POST') return methodNotAllowed(response, ['POST']);
    const auth = requireMutationAuth(request, response);
    if (auth) return auth;
    const file = validateImagePayload(await readJson(request));
    const command = new PutObjectCommand({
      Bucket: file.bucket,
      Key: file.object_key,
      ContentType: file.mime_type
    });
    const expiresIn = optionalNumberEnv('SIGNED_URL_EXPIRATION_SECONDS', 900);
    const uploadUrl = await getSignedUrl(getR2Client(), command, { expiresIn });
    const { rows } = await pool.query(
      `insert into evidence_files (
        related_record_id, related_record_type, line, file_category, bucket, object_key,
        original_name, mime_type, file_size, checksum, uploaded_by
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       returning *`,
      [
        file.related_record_id,
        file.related_record_type,
        file.line,
        file.file_category,
        file.bucket,
        file.object_key,
        file.original_name,
        file.mime_type,
        file.file_size,
        file.checksum,
        file.uploaded_by
      ]
    );
    return json(response, 201, { ok: true, uploadUrl, file: rows[0], expiresIn });
  }, req, res);
}
