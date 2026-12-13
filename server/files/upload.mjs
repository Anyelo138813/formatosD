import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getR2Client } from '../../lib/r2.mjs';
import { json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';
import { validateImagePayload } from './_file-utils.mjs';

const ER_REPORT_TYPES = new Set(['annex1', 'annex2', 'engineeringReport', 'trialSetsControl']);
function isErEvidenceUpload(file) {
  return ER_REPORT_TYPES.has(file.related_record_type) && file.file_category === 'er_evidence' && file.uploaded_by === 'ER';
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'POST') return methodNotAllowed(response, ['POST']);
    const body = await readJson(request);
    const file = validateImagePayload(body);
    if (!isErEvidenceUpload(file)) {
      const auth = requireMutationAuth(request, response);
      if (auth) return auth;
    }
    const data = String(body.data || '');
    if (!data) return json(response, 400, { ok: false, message: 'data is required' });
    const buffer = Buffer.from(data, 'base64');
    if (!buffer.length) return json(response, 400, { ok: false, message: 'Invalid file data' });

    await getR2Client().send(new PutObjectCommand({
      Bucket: file.bucket,
      Key: file.object_key,
      ContentType: file.mime_type,
      Body: buffer
    }));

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
        buffer.length,
        file.checksum,
        file.uploaded_by
      ]
    );
    return json(response, 201, { ok: true, file: rows[0] });
  }, req, res);
}
