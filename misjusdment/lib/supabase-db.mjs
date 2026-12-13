import pg from 'pg';
import { loadEnvLocal } from './load-env-local.mjs';
import { requiredEnv } from './env.mjs';

const { Pool } = pg;

let supabasePool;

export function getSupabasePool() {
  loadEnvLocal();
  if (!supabasePool) {
    supabasePool = new Pool({
      connectionString: requiredEnv('SUPABASE_DATABASE_URL'),
      ssl: { rejectUnauthorized: false }
    });
  }
  return supabasePool;
}
