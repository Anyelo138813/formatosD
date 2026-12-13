import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';

export const missingObject = error => ['NoSuchKey', 'NotFound'].includes(error.name) || error.$metadata?.httpStatusCode === 404;
export const reportPrefix = row => `er-reports/${row.report_type}/${row.id}/`;
export const backupKey = key => key.replace(/^er-reports\//, 'er-backups/');
export const snapshotKey = (row, version, token) => `${reportPrefix(row)}versions/${String(version).padStart(10, '0')}-${token}.json`;
export function snapshot(row, values) {
  return { kind: 'er-report-version', report: { id: row.id, type: row.report_type, version: row.version, name: row.name, status: row.status, date: row.updated_at }, values };
}
export async function markVersion(storage, row, key = row.object_key) {
  if (!key.startsWith(`${reportPrefix(row)}versions/`)) return;
  const version = Number(key.match(/\/versions\/(\d{10})-/)?.[1]);
  const index = `${reportPrefix(row)}history/${String(version).padStart(10, '0')}.json`;
  for (const location of [key, backupKey(key)]) {
    await storage.send(new PutObjectCommand({ Bucket: row.bucket, Key: `${location}.committed`, Body: '{}', ContentType: 'application/json' }));
  }
  for (const location of [index, backupKey(index)]) {
    await storage.send(new PutObjectCommand({ Bucket: row.bucket, Key: location, Body: JSON.stringify({ id: row.id, type: row.report_type, version, key, date: new Date().toISOString() }), ContentType: 'application/json' }));
  }
}

async function indexedEntries(storage, row) {
  const entries = [];
  for (let end = row.version; end > 0; end -= 8) {
    await Promise.all(Array.from({ length: Math.min(8, end) }, async (_, offset) => {
      const version = end - offset;
      const key = `${reportPrefix(row)}history/${String(version).padStart(10, '0')}.json`;
      for (const location of [key, backupKey(key)]) {
        try {
          const object = await storage.send(new GetObjectCommand({ Bucket: row.bucket, Key: location }));
          const entry = JSON.parse(await object.Body.transformToString());
          if (entry.id !== row.id || entry.type !== row.report_type || entry.version !== version || !entry.key?.startsWith(`${reportPrefix(row)}versions/${String(version).padStart(10, '0')}-`)) throw new Error('El índice del historial no corresponde al reporte.');
          entries.push({ version, date: entry.date, keys: [entry.key, backupKey(entry.key)], backedUp: null });
          break;
        } catch (error) {
          if (!missingObject(error)) throw error;
        }
      }
    }));
  }
  if (!entries.some(entry => entry.version === row.version) && row.object_key.startsWith(`${reportPrefix(row)}versions/`)) entries.push({ version: row.version, date: row.updated_at, keys: [row.object_key, backupKey(row.object_key)], backedUp: null });
  return entries.sort((a, b) => b.version - a.version);
}

async function listKeys(storage, bucket, prefix) {
  const files = [];
  let token;
  do {
    const page = await storage.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    files.push(...(page.Contents || []));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
    if (page.IsTruncated && !token) throw new Error('No se pudo completar la consulta del historial.');
  } while (token);
  return files;
}

export async function reportObjects(storage, row, allowIndexFallback = false) {
  const prefix = reportPrefix(row);
  try {
    const [primary, backup] = await Promise.all([
      listKeys(storage, row.bucket, prefix),
      listKeys(storage, row.bucket, backupKey(prefix))
    ]);
    return [...primary, ...backup];
  } catch (error) {
    if (!allowIndexFallback || (!missingObject(error) && !['AccessDenied', 'NotImplemented'].includes(error.name))) throw error;
    const keys = new Set();
    for (const entry of await indexedEntries(storage, row)) {
      for (const key of entry.keys) { keys.add(key); keys.add(`${key}.committed`); }
      const index = `${prefix}history/${String(entry.version).padStart(10, '0')}.json`;
      keys.add(index);keys.add(backupKey(index));
    }
    return [...keys].map(Key => ({ Key }));
  }
}

export async function versionEntries(storage, row) {
  const versions = new Map();
  let files;
  try { files = await reportObjects(storage, row); }
  catch (error) {
    if (missingObject(error) || ['AccessDenied', 'NotImplemented'].includes(error.name)) return indexedEntries(storage, row);
    throw error;
  }
  const existing = new Set(files.map(file => file.Key));
  // The database pointer proves the current object committed, even if writing
  // its marker was interrupted. Unconfirmed older uploads are never history.
  const candidates = files.filter(file => file.Key?.endsWith('.json.committed'));
  if (row.object_key.startsWith(`${reportPrefix(row)}versions/`)) candidates.push({ Key: `${row.object_key}.committed`, LastModified: row.updated_at });
  for (const file of candidates) {
    const match = file.Key?.match(/\/versions\/(\d{10})-[0-9a-f-]+\.json\.committed$/i);
    if (!match) continue;
    const version = Number(match[1]);
    if (!Number.isSafeInteger(version) || version < 1 || version > row.version) continue;
    const entry = versions.get(version) || { version, date: file.LastModified, keys: [], backedUp: false };
    const key = file.Key.replace(/\.committed$/, '').replace(/^er-backups\//, 'er-reports/');
    entry.keys.push(key, backupKey(key));
    if (existing.has(backupKey(key))) entry.backedUp = true;
    if (new Date(file.LastModified) > new Date(entry.date)) entry.date = file.LastModified;
    versions.set(version, entry);
  }
  return [...versions.values()].sort((a, b) => b.version - a.version);
}

export async function readVersion(storage, row, version = row.version) {
  let keys;
  if (version === row.version) keys = [row.object_key, backupKey(row.object_key)];
  else {
    const entry = (await versionEntries(storage, row)).find(item => item.version === version);
    if (!entry) throw Object.assign(new Error('Esta versión no tiene un respaldo disponible.'), { statusCode: 404 });
    keys = entry.keys.sort((a, b) => Number(a.startsWith('er-backups/')) - Number(b.startsWith('er-backups/')));
  }
  for (const key of [...new Set(keys)]) {
    try {
      const object = await storage.send(new GetObjectCommand({ Bucket: row.bucket, Key: key }));
      const data = JSON.parse(await object.Body.transformToString());
      if (data?.kind === 'er-report-version') {
        if (data.report?.id !== row.id || data.report.type !== row.report_type || data.report.version !== version || !data.values) throw new Error('El respaldo no corresponde a la versión solicitada.');
        return { values: data.values, metadata: data.report, recoveredFromBackup: key.startsWith('er-backups/') };
      }
      if (version !== row.version) throw new Error('La versión guardada tiene un formato inesperado.');
      return { values: data, metadata: { version }, recoveredFromBackup: false };
    } catch (error) {
      if (!missingObject(error) && !(error instanceof SyntaxError)) throw error;
    }
  }
  throw Object.assign(new Error('El reporte aparece en la lista, pero su archivo de contenido y su respaldo no están disponibles. Revisa el historial o recupera el avance de este navegador.'), { statusCode: 404 });
}
