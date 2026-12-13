import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getR2Client } from '../../lib/r2.mjs';
import { requiredEnv } from '../../lib/env.mjs';
import { asNumber, asText, json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';

const EXCEL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function safeName(value) {
  return String(value || 'material-delivery.xlsx').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+|_+$/g, '') || 'material-delivery.xlsx';
}

function assertUuid(value, field) {
  const text = asText(value);
  if (!text || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text)) throw new Error(`${field} is invalid`);
  return text;
}

function validatePayload(body) {
  const plantId = assertUuid(body.plant_id, 'plant_id');
  const reportId = assertUuid(body.report_id, 'report_id');
  const version = asNumber(body.report_version);
  const originalName = safeName(body.original_name || body.fileName);
  const mimeType = asText(body.mime_type || body.contentType) || EXCEL_TYPE;
  const data = asText(body.data);
  if (!Number.isInteger(version) || version < 1) throw new Error('report_version is invalid');
  if (!originalName.toLowerCase().endsWith('.xlsx')) throw new Error('Only .xlsx files are supported');
  if (mimeType !== EXCEL_TYPE) throw new Error('Unsupported MIME type');
  if (!data) throw new Error('data is required');
  const buffer = Buffer.from(data, 'base64');
  if (!buffer.length) throw new Error('Invalid file data');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  return {
    plantId,
    reportId,
    version,
    originalName,
    mimeType,
    buffer,
    bucket: requiredEnv('R2_BUCKET_NAME'),
    objectKey: `material-delivery/${plantId}/${reportId}/v${version}/${timestamp}-${originalName}`
  };
}

export default function handler(req, res) {
  return withApi(async (request, response) => {
    if (request.method !== 'POST') return methodNotAllowed(response, ['POST']);
    const auth = requireMutationAuth(request, response);
    if (auth) return auth;
    const file = validatePayload(await readJson(request));
    await getR2Client().send(new PutObjectCommand({
      Bucket: file.bucket,
      Key: file.objectKey,
      ContentType: file.mimeType,
      Body: file.buffer
    }));
    return json(response, 201, {
      ok: true,
      file: {
        bucket: file.bucket,
        object_key: file.objectKey,
        original_name: file.originalName,
        mime_type: file.mimeType,
        size_bytes: file.buffer.length
      }
    });
  }, req, res);
}
