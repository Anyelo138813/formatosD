import crypto from 'node:crypto';
import { getPool } from '../lib/db.mjs';

export function json(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function methodNotAllowed(res, allowed) {
  res.setHeader('Allow', allowed.join(', '));
  return json(res, 405, { ok: false, message: 'Method not allowed' });
}

export async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  return JSON.parse(raw);
}

export function requireMutationAuth(req, res) {
  const token = process.env.API_ACCESS_TOKEN;
  if (!token) {
    json(res, 503, {
      ok: false,
      message: 'API_ACCESS_TOKEN must be configured before write operations are enabled.'
    });
    return true;
  }
  if (hasValidSessionCookie(req, token)) return false;
  const expected = `Bearer ${token}`;
  if (req.headers.authorization !== expected) {
    json(res, 401, { ok: false, message: 'Unauthorized' });
    return true;
  }
  return false;
}

export function entryPassword() {
  return process.env.ENTRY_ACCESS_PASSWORD || process.env.API_ACCESS_TOKEN;
}

export function signSession(value, secret = process.env.API_ACCESS_TOKEN || '') {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

export function sessionCookieValue() {
  const issuedAt = String(Date.now());
  return `${issuedAt}.${signSession(issuedAt)}`;
}

export function hasValidSessionCookie(req, secret = process.env.API_ACCESS_TOKEN || '') {
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\s*)aoi_entry_session=([^;]+)/);
  if (!match || !secret) return false;
  const [issuedAt, signature] = decodeURIComponent(match[1]).split('.');
  if (!issuedAt || !signature) return false;
  const ageMs = Date.now() - Number(issuedAt);
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > 12 * 60 * 60 * 1000) return false;
  const expected = signSession(issuedAt, secret);
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

export function asText(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

export function asNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function assertLine(line, { allowAll = false } = {}) {
  const raw = asText(line)?.toUpperCase();
  const normalized = raw?.match(/^(?:MA|L)\s*0?(\d{1,2})$/);
  const value = normalized ? `L${Number(normalized[1])}` : raw;
  const valid = allowAll ? /^(L([1-9]|1[0-4])|ALL)$/.test(value || '') : /^L([1-9]|1[0-4])$/.test(value || '');
  if (!valid) throw new Error(allowAll ? 'Invalid line' : 'Invalid line. ALL is not allowed for normal records.');
  return value;
}

export function assertDate(value, field = 'date') {
  const text = asText(value);
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`Invalid ${field}`);
  return text;
}

export function assertTime(value, field = 'time') {
  const text = asText(value);
  if (!text) return null;
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(text)) throw new Error(`Invalid ${field}`);
  return text;
}

export function stableRecordId(prefix, parts) {
  const hash = crypto.createHash('sha256').update(parts.map((part) => String(part ?? '')).join('|')).digest('hex').slice(0, 18);
  return `${prefix}-${hash}`;
}

export function publicMisjudgmentRow(row) {
  return {
    id: row.id,
    record_id: row.record_id,
    record_date: row.record_date,
    period_type: row.period_type,
    period_label: row.period_label,
    shift: row.shift,
    line: row.line,
    metric_label: row.metric_label,
    internal_model: row.internal_model,
    external_model: row.external_model,
    destination: row.destination,
    production_quantity: row.production_quantity,
    ng_quantity: row.ng_quantity,
    misjudgment_quantity: row.misjudgment_quantity,
    misjudgment_rate: row.misjudgment_rate === null ? null : Number(row.misjudgment_rate),
    target: row.target === null ? null : Number(row.target),
    responsible: row.responsible,
    comments: row.comments,
    source: row.source,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export async function withApi(handler, req, res) {
  try {
    return await handler(req, res, getPool());
  } catch (error) {
    const status = error.statusCode || 500;
    return json(res, status, { ok: false, message: error.message || 'Internal server error' });
  }
}
