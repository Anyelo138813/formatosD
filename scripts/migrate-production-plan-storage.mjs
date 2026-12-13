import { readFile } from 'node:fs/promises';
import { getPool } from '../lib/db.mjs';

const pool = getPool();
try {
  const sql = await readFile(new URL('../migrations/009_production_plan_neon_r2.sql', import.meta.url), 'utf8');
  await pool.query(sql);
  const sources = await pool.query('select count(*)::integer as count from production_plan_sources');
  const rows = await pool.query('select count(*)::integer as count from production_plan_rows');
  console.log(`Production Plan schema ready. Sources: ${sources.rows[0].count}. Rows: ${rows.rows[0].count}.`);
} finally {
  await pool.end();
}
