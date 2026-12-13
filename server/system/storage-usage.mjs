import { json, methodNotAllowed, withApi } from '../_utils.mjs';

const FILE_TABLES = [
  { table: 'evidence_files', column: 'file_size', label: 'AOI evidence' },
  { table: 'production_plan_sources', column: 'size_bytes', label: 'Production Plan files' },
  { table: 'source_file_versions', column: 'size_bytes', label: 'Source files' },
  { table: 'material_delivery_files', column: 'size_bytes', label: 'Delivery reports' },
  { table: 'annex1_sample_files', column: 'size_bytes', label: 'Annex 1 reports' }
];

function envBytes(names) {
  for (const name of names) {
    const value = process.env[name];
    if (value === undefined || value === '') continue;
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) continue;
    if (name.endsWith('_GB')) return Math.round(number * 1024 * 1024 * 1024);
    if (name.endsWith('_MB')) return Math.round(number * 1024 * 1024);
    return Math.round(number);
  }
  return null;
}

function usageBlock(usedBytes, limitBytes) {
  const used = Number(usedBytes) || 0;
  const limit = Number(limitBytes) || null;
  return {
    used_bytes: used,
    limit_bytes: limit,
    available_bytes: limit ? Math.max(0, limit - used) : null,
    percent_used: limit ? Number(((used / limit) * 100).toFixed(2)) : null
  };
}

async function tableExists(pool, table, column) {
  const { rows } = await pool.query(
    `select 1
       from information_schema.columns
      where table_schema = 'public'
        and table_name = $1
        and column_name = $2
      limit 1`,
    [table, column]
  );
  return rows.length > 0;
}

async function fileTableUsage(pool, { table, column, label }) {
  if (!await tableExists(pool, table, column)) {
    return { table, label, used_bytes: 0, rows: 0, available: false };
  }
  const deletedFilter = await tableExists(pool, table, 'deleted_at') ? 'where deleted_at is null' : '';
  const { rows } = await pool.query(
    `select coalesce(sum(${column}), 0)::bigint as used_bytes, count(*)::bigint as rows
       from public.${table}
       ${deletedFilter}`
  );
  return {
    table,
    label,
    used_bytes: Number(rows[0]?.used_bytes) || 0,
    rows: Number(rows[0]?.rows) || 0,
    available: true
  };
}

async function handleGet(req, res, pool) {
  const dbLimit = envBytes(['DATABASE_STORAGE_LIMIT_BYTES', 'DATABASE_STORAGE_LIMIT_MB', 'DATABASE_STORAGE_LIMIT_GB']);
  const fileLimit = envBytes(['FILE_STORAGE_LIMIT_BYTES', 'FILE_STORAGE_LIMIT_MB', 'FILE_STORAGE_LIMIT_GB', 'R2_STORAGE_LIMIT_BYTES', 'R2_STORAGE_LIMIT_MB', 'R2_STORAGE_LIMIT_GB']);
  const db = await pool.query(
    `select current_database() as database_name,
            pg_database_size(current_database())::bigint as used_bytes`
  );
  const relationStats = await pool.query(
    `select n.nspname as schema_name,
            c.relname as table_name,
            pg_total_relation_size(c.oid)::bigint as total_bytes
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r','p','m')
      order by pg_total_relation_size(c.oid) desc
      limit 10`
  );
  const files = await Promise.all(FILE_TABLES.map(item => fileTableUsage(pool, item)));
  const fileUsed = files.reduce((sum, item) => sum + item.used_bytes, 0);

  return json(res, 200, {
    ok: true,
    updated_at: new Date().toISOString(),
    database_name: db.rows[0]?.database_name || '',
    database: usageBlock(db.rows[0]?.used_bytes, dbLimit),
    files: {
      ...usageBlock(fileUsed, fileLimit),
      tables: files
    },
    largest_tables: relationStats.rows.map(row => ({
      schema: row.schema_name,
      table: row.table_name,
      total_bytes: Number(row.total_bytes) || 0
    }))
  });
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'GET') return handleGet(request, response, pool);
    return methodNotAllowed(response, ['GET']);
  }, req, res);
}
