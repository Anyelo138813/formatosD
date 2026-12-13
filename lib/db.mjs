import pg from 'pg';
import { loadEnvLocal } from './load-env-local.mjs';
import { requiredEnv } from './env.mjs';

const { Pool } = pg;

let pool;

export function getPool() {
  loadEnvLocal();
  if (!pool) {
    pool = new Pool({
      connectionString: requiredEnv('DATABASE_URL'),
      ssl: { rejectUnauthorized: false }
    });
  }
  return pool;
}
