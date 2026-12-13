import { readFile } from 'node:fs/promises';
import { getPool } from '../lib/db.mjs';

const pool=getPool();
try {
  const sql=await readFile(new URL('../migrations/008_er_reports.sql',import.meta.url),'utf8');
  await pool.query(sql);
  const result=await pool.query('select count(*)::integer as count from er_reports');
  console.log(`ER schema ready. Existing reports: ${result.rows[0].count}.`);
} finally { await pool.end(); }
