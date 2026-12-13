import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import pg from 'pg';
import xlsx from 'xlsx';
import { loadEnvLocal } from '../lib/load-env-local.mjs';
import { requiredEnv } from '../lib/env.mjs';

const { Pool } = pg;

const sourcePath = resolve(process.argv[2] || '');
const targetLine = String(process.argv[3] || '').trim().toUpperCase();
const sourceFile = basename(sourcePath);

if (!process.argv[2] || !/^L([1-9]|1[0-3])$/.test(targetLine)) {
  console.error('Usage: node scripts/import-aoi-template-line.mjs <xlsx-file> L10');
  process.exit(1);
}

function text(value) {
  if (value === null || value === undefined) return null;
  const clean = String(value).trim();
  return clean || null;
}

function normalizeModel(value) {
  return text(value)?.toUpperCase().replace(/\s+/g, '') || null;
}

function baseModel(value) {
  return normalizeModel(value)?.replace(/\([^)]*\)/g, '') || null;
}

function findHeaderIndex(rows) {
  return rows.findIndex(row => row.some(cell => String(cell).trim().toLowerCase() === 'model'));
}

function rowObject(headers, row) {
  return Object.fromEntries(headers.map((header, index) => [header || `Column ${index + 1}`, row[index] ?? '']));
}

function recordsFromWorkbook(file) {
  const workbook = xlsx.readFile(file, { cellDates: false });
  const records = [];
  for (const sheetName of workbook.SheetNames) {
    const rows = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '' });
    const headerIndex = findHeaderIndex(rows);
    if (headerIndex < 0) continue;
    const headers = rows[headerIndex].map(header => text(header) || '');
    for (let index = headerIndex + 1; index < rows.length; index += 1) {
      const raw = rows[index];
      if (!raw.some(cell => text(cell))) continue;
      const data = rowObject(headers, raw);
      const model = text(data.Model);
      const templateName = text(data.Name);
      if (!model && !templateName) continue;
      records.push({
        line: targetLine,
        template_name: templateName,
        model,
        model_normalized: normalizeModel(model),
        model_base_normalized: baseModel(model),
        bom: text(data.Bom),
        recipe_type: text(data['Recipe Type']),
        nation: text(data.Nation),
        save_time_raw: text(data['Save Time']),
        last_used_time_raw: text(data['Last Used Time']),
        creation_time_raw: text(data['Creation time']),
        source_page: text(data['Source Page'] ?? data.Control),
        source_file: sourceFile,
        source_sheet: sheetName,
        source_row_number: index + 1,
        source_row: data
      });
    }
  }
  return records;
}

async function main() {
  loadEnvLocal();
  const pool = new Pool({
    connectionString: requiredEnv('DATABASE_URL'),
    ssl: { rejectUnauthorized: false }
  });
  try {
    const migration = await readFile(resolve('migrations/007_aoi_template_library.sql'), 'utf8');
    await pool.query(migration);
    const records = recordsFromWorkbook(sourcePath);
    if (!records.length) throw new Error(`No template records found in ${sourceFile}`);

    const client = await pool.connect();
    try {
      await client.query('begin');
      const before = await client.query(
        `select count(*)::int as total
         from aoi_template_library
         where deleted_at is null and line = $1`,
        [targetLine]
      );
      const replaced = await client.query(
        `update aoi_template_library
         set deleted_at = now(), updated_at = now()
         where deleted_at is null
           and line = $1
           and coalesce(source_file,'') not in ('manual','web','template_record')`,
        [targetLine]
      );

      for (const record of records) {
        await client.query(
          `insert into aoi_template_library (
            line, template_name, model, model_normalized, model_base_normalized,
            bom, recipe_type, nation, save_time_raw, last_used_time_raw, creation_time_raw,
            source_page, source_file, source_sheet, source_row_number, source_row
          ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
          on conflict (source_file, source_sheet, source_row_number) do update set
            line = excluded.line,
            template_name = excluded.template_name,
            model = excluded.model,
            model_normalized = excluded.model_normalized,
            model_base_normalized = excluded.model_base_normalized,
            bom = excluded.bom,
            recipe_type = excluded.recipe_type,
            nation = excluded.nation,
            save_time_raw = excluded.save_time_raw,
            last_used_time_raw = excluded.last_used_time_raw,
            creation_time_raw = excluded.creation_time_raw,
            source_page = excluded.source_page,
            source_row = excluded.source_row,
            deleted_at = null,
            updated_at = now()`,
          [
            record.line,
            record.template_name,
            record.model,
            record.model_normalized,
            record.model_base_normalized,
            record.bom,
            record.recipe_type,
            record.nation,
            record.save_time_raw,
            record.last_used_time_raw,
            record.creation_time_raw,
            record.source_page,
            record.source_file,
            record.source_sheet,
            record.source_row_number,
            JSON.stringify(record.source_row)
          ]
        );
      }
      await client.query('commit');
      console.log(`Line ${targetLine} before: ${before.rows[0].total}`);
      console.log(`Soft-deleted imported rows: ${replaced.rowCount}`);
      console.log(`Imported corrected rows: ${records.length}`);
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }

    const { rows } = await pool.query(
      `select count(*)::int as total,
        count(distinct model_base_normalized)::int as models,
        count(distinct nation)::int as nations
       from aoi_template_library
       where deleted_at is null and line = $1`,
      [targetLine]
    );
    console.log(`Line ${targetLine} after: ${rows[0].total} rows, ${rows[0].models} base models, ${rows[0].nations} nations.`);
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
