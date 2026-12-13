import crypto from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getR2Client } from '../../lib/r2.mjs';
import { requiredEnv } from '../../lib/env.mjs';
import { json, methodNotAllowed, readJson, requireMutationAuth, withApi } from '../_utils.mjs';
import { backupKey, reportPrefix, snapshotKey, snapshot, readVersion, versionEntries, reportObjects, markVersion } from './versions.mjs';

const types = new Set(['annex1', 'annex2', 'engineeringReport', 'trialSetsControl']);
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
function collectEvidenceFileIds(value, ids = new Set()) {
  if (!value || typeof value !== 'object') return ids;
  if (typeof value.photoFileId === 'string' && /^[0-9a-f-]{36}$/i.test(value.photoFileId)) ids.add(value.photoFileId);
  if (typeof value.fileId === 'string' && /^[0-9a-f-]{36}$/i.test(value.fileId)) ids.add(value.fileId);
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') collectEvidenceFileIds(child, ids);
  }
  return ids;
}
export function validateReport(body) {
  if (!types.has(body.type)) throw fail('Tipo de reporte invalido');
  if (!body.values || typeof body.values !== 'object' || Array.isArray(body.values)) throw fail('Datos de reporte invalidos');
  if (body.type === 'annex1' && !Array.isArray(body.values.samples)) throw fail('Muestras invalidas');
  if (body.type === 'annex2' && !body.values.models) throw fail('Modelos de Annex 2 invalidos');
  if (body.type === 'engineeringReport' && !Array.isArray(body.values.problems)) throw fail('Problemas invalidos');
  if (body.type === 'trialSetsControl' && !Array.isArray(body.values.rows)) throw fail('Filas de Trial Sets invalidas');
  if (!['draft', 'completed'].includes(body.status)) throw fail('Estado invalido');
  if (!body.name || typeof body.name !== 'string' || body.name.length > 240) throw fail('Nombre invalido');
  if (body.id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id)) throw fail('ID invalido');
  if (body.expectedVersion !== undefined && (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 0)) throw fail('Version invalida');
  const payload = JSON.stringify(body.values);
  if (Buffer.byteLength(payload) > 3 * 1024 * 1024) throw fail('El reporte contiene demasiadas fotos sin subir. Vuelve a guardar las evidencias antes de continuar.', 413);
  return payload;
}
export function summary(row) {
  return { id: row.id, type: row.report_type, name: row.name, reportNumber: row.report_number,
    status: row.status, version: row.version, date: row.updated_at, internalModel: row.internal_model,
    modelName: row.internal_model, customerModel: row.customer_model, rollingNumber: row.rolling,
    order: row.rolling, sampleCount: row.sample_count, storage: 'neon-r2', summaryOnly: true };
}

export async function handleReports(req, res, pool, storage) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET') {
    const id = url.searchParams.get('id');
    if (id) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw fail('ID invalido');
      const { rows } = await pool.query('select * from er_reports where id=$1', [id]);
      if (!rows[0]) throw fail('Reporte no encontrado', 404);
      const row = rows[0];
      storage ||= getR2Client();
      res.setHeader('Cache-Control', 'no-store');
      if (url.searchParams.get('history') === '1') {
        const entries = await versionEntries(storage, row);
        return json(res, 200, { ok: true, currentVersion: row.version, versions: entries.map(({ version, date, backedUp }) => ({ version, date, backedUp, isCurrent: version === row.version })) });
      }
      const version = url.searchParams.has('version') ? Number(url.searchParams.get('version')) : row.version;
      if (!Number.isSafeInteger(version) || version < 1 || version > row.version) throw fail('Version invalida');
      const data = await readVersion(storage, row, version);
      return json(res, 200, { ok: true, report: { ...summary(row), ...data.metadata, version, summaryOnly: false, values: data.values, recoveredFromBackup: data.recoveredFromBackup } });
    }
    const type = url.searchParams.get('type');
    if (!types.has(type)) throw fail('Tipo invalido');
    const offset = Number(url.searchParams.get('offset') || 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw fail('Pagina invalida');
    const { rows } = await pool.query('select * from er_reports where report_type=$1 order by updated_at desc,id limit 101 offset $2', [type, offset]);
    res.setHeader('Cache-Control', 'no-store');
    return json(res, 200, { ok: true, reports: rows.slice(0, 100).map(summary), nextOffset: rows.length > 100 ? offset + 100 : null });
  }
  if (req.method === 'DELETE') {
    if (requireMutationAuth(req, res)) return;
    const id = url.searchParams.get('id');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '')) throw fail('ID invalido');
    const client = await pool.connect();
    storage ||= getR2Client();
    try {
      await client.query('begin');
      const current = await client.query('select * from er_reports where id=$1 for update', [id]);
      const report = current.rows[0];
      if (!report) {
        await client.query('commit');
        return json(res, 200, { ok: true, deleted: false });
      }
      let evidenceIds = [];
      // Explicit deletion removes every retained version, backup and its evidence.
      const objects = await reportObjects(storage, report, true);
      const objectKeys = [...new Set([report.object_key, ...objects.map(object => object.Key)])];
      const ids = new Set();
      for (const key of objectKeys) {
        if (key.endsWith('.committed')) continue;
        try {
          const object = await storage.send(new GetObjectCommand({ Bucket: report.bucket, Key: key }));
          collectEvidenceFileIds(JSON.parse(await object.Body.transformToString()), ids);
        } catch {}
      }
      evidenceIds = [...ids];
      const evidence = await client.query(
        `update evidence_files set deleted_at=now()
         where deleted_at is null and (related_record_id=$1::uuid or id = any($2::uuid[]))
         returning bucket, object_key`,
        [id, evidenceIds]
      );
      const { rows } = await client.query('delete from er_reports where id=$1 returning bucket,object_key', [id]);
      await client.query('commit');
      if (rows[0]) for (const key of objectKeys) await storage.send(new DeleteObjectCommand({ Bucket: report.bucket, Key: key })).catch(() => {});
      await Promise.all(evidence.rows.map(file => storage.send(new DeleteObjectCommand({ Bucket: file.bucket, Key: file.object_key })).catch(() => {})));
      return json(res, 200, { ok: true, deleted: true, evidenceDeleted: evidence.rows.length });
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally { client.release(); }
  }
  if (req.method !== 'POST') return methodNotAllowed(res, ['GET', 'POST', 'DELETE']);
  let body = await readJson(req);
  if (body.action === 'restore') {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id || '') || !Number.isSafeInteger(body.version) || body.version < 1) throw fail('Version invalida');
    const { rows } = await pool.query('select * from er_reports where id=$1', [body.id]);
    if (!rows[0]) throw fail('Reporte no encontrado', 404);
    if (body.version > rows[0].version) throw fail('Version invalida');
    const archived = await readVersion(storage || getR2Client(), rows[0], body.version);
    body = { id: body.id, expectedVersion: body.expectedVersion, type: rows[0].report_type, status: 'draft', name: archived.metadata.name || rows[0].name, values: archived.values };
  }
  validateReport(body);
  const id = body.id || crypto.randomUUID();
  const bucket = requiredEnv('R2_BUCKET_NAME');
  storage ||= getR2Client();
  let key;
  const values = body.values;
  const model = String(values.internalModel || values.modelName || '').slice(0, 200);
  const rolling = String(values.rollingNumber || '').slice(0, 200);
  const customer = String(values.customerModel || '').slice(0, 200);
  const client = await pool.connect();
  const uploadedKeys = [];
  let committed = false, commitAttempted = false;
  try {
    await client.query('begin');
    // Serialize updates, including concurrent first saves using the same id.
    await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [id]);
    const { rows } = await client.query('select * from er_reports where id=$1 for update', [id]);
    const previous = rows[0];
    if (previous && previous.report_type !== body.type) throw fail('Tipo de reporte incompatible', 409);
    if (previous && body.expectedVersion !== previous.version) throw fail('El reporte cambio en otra ventana. Vuelve a cargarlo antes de guardar.', 409);
    if (!previous && body.expectedVersion > 0) throw fail('El reporte ya no existe. Recupera el avance como un reporte nuevo.', 409);
    // Preserve the last legacy capture before moving to immutable version files.
    if (previous && !previous.object_key.startsWith(`${reportPrefix(previous)}versions/`)) {
      let legacy;
      try { legacy = await readVersion(storage, previous); }
      catch (error) { if (error.statusCode !== 404) throw error; }
      if (legacy) {
        const archiveKey = snapshotKey(previous, previous.version, crypto.randomUUID());
        const archive = JSON.stringify(snapshot(previous, legacy.values));
        await storage.send(new PutObjectCommand({ Bucket: previous.bucket, Key: archiveKey, Body: archive, ContentType: 'application/json' }));
        await storage.send(new PutObjectCommand({ Bucket: previous.bucket, Key: backupKey(archiveKey), Body: archive, ContentType: 'application/json' }));
        await markVersion(storage, previous, archiveKey);
      }
    }
    if (previous) await markVersion(storage, previous);
    const version = (previous?.version || 0) + 1;
    key = snapshotKey({ id, report_type: body.type }, version, crypto.randomUUID());
    const payload = JSON.stringify(snapshot({ id, report_type: body.type, version, name: body.name, status: body.status, updated_at: new Date().toISOString() }, values));
    await storage.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: payload, ContentType: 'application/json' }));
    uploadedKeys.push(key);
    await storage.send(new PutObjectCommand({ Bucket: bucket, Key: backupKey(key), Body: payload, ContentType: 'application/json' }));
    uploadedKeys.push(backupKey(key));
    const result = await client.query(`insert into er_reports
      (id,report_type,name,report_number,status,version,internal_model,customer_model,rolling,bucket,object_key,sample_count)
      values ($1,$2,$3,$4,$5,1,$6,$7,$8,$9,$10,$11)
      on conflict (id) do update set name=excluded.name,status=excluded.status,version=er_reports.version+1,
      internal_model=excluded.internal_model,customer_model=excluded.customer_model,rolling=excluded.rolling,
      bucket=excluded.bucket,object_key=excluded.object_key,sample_count=excluded.sample_count,updated_at=now() returning *`,
    [id,body.type,body.name,previous?.report_number || `${body.type === 'annex1' ? 'ANNEX1' : body.type === 'annex2' ? 'ANNEX2' : body.type === 'trialSetsControl' ? 'TRIAL' : 'ER'}-${id}`,body.status,model,customer,rolling,bucket,key,values.samples?.length||values.rows?.length||values.differences?.length||0]);
    commitAttempted = true;
    await client.query('commit');
    committed = true;
    // Previous versions and their photographs stay available for recovery.
    await markVersion(storage, { id, report_type: body.type, bucket }, key).catch(() => {});
    return json(res, 200, { ok: true, report: summary(result.rows[0]) });
  } catch (error) {
    if (!committed) {
      await client.query('rollback');
      // A lost connection during COMMIT has an unknown outcome; keep its object.
      if (!commitAttempted) for (const uploadedKey of uploadedKeys) await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: uploadedKey })).catch(() => {});
    }
    throw error;
  } finally { client.release(); }
}
export default function handler(req, res) { return withApi(handleReports, req, res); }
