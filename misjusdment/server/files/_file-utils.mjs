import path from 'node:path';
import crypto from 'node:crypto';
import { optionalNumberEnv, requiredEnv } from '../../lib/env.mjs';
import { assertLine, asNumber, asText } from '../_utils.mjs';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export function validateImagePayload(body) {
  const originalName = asText(body.original_name || body.fileName);
  const mimeType = asText(body.mime_type || body.contentType);
  const fileSize = asNumber(body.file_size || body.size);
  const relatedRecordId = asText(body.related_record_id || body.checklist_id);
  const line = assertLine(body.line);
  const recordId = asText(body.record_id || relatedRecordId);
  if (!originalName) throw new Error('original_name is required');
  if (!relatedRecordId) throw new Error('related_record_id is required');
  if (!ALLOWED_MIME.has(mimeType)) throw new Error('Unsupported MIME type');
  const ext = path.extname(originalName).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) throw new Error('Unsupported file extension');
  if (ext === '.jpg' && mimeType !== 'image/jpeg') throw new Error('MIME and extension do not match');
  if (ext === '.jpeg' && mimeType !== 'image/jpeg') throw new Error('MIME and extension do not match');
  if (ext === '.png' && mimeType !== 'image/png') throw new Error('MIME and extension do not match');
  if (ext === '.webp' && mimeType !== 'image/webp') throw new Error('MIME and extension do not match');
  const maxBytes = optionalNumberEnv('MAX_IMAGE_SIZE_MB', 10) * 1024 * 1024;
  if (fileSize !== null && fileSize > maxBytes) throw new Error('File is larger than MAX_IMAGE_SIZE_MB');
  const now = new Date();
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const fileId = crypto.randomUUID();
  const objectKey = `checklists/${year}/${month}/${recordId}/${line}/${fileId}${ext === '.jpeg' ? '.jpg' : ext}`;
  return {
    related_record_id: relatedRecordId,
    related_record_type: asText(body.related_record_type) || 'checklist_line',
    line,
    file_category: asText(body.file_category) || 'checklist_evidence',
    bucket: requiredEnv('R2_BUCKET_NAME'),
    object_key: objectKey,
    original_name: originalName,
    mime_type: mimeType,
    file_size: fileSize,
    checksum: asText(body.checksum),
    uploaded_by: asText(body.uploaded_by)
  };
}
