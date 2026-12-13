import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import pg from 'pg';
import xlsx from 'xlsx';
import { loadEnvLocal } from '../lib/load-env-local.mjs';
import { requiredEnv } from '../lib/env.mjs';

const { Pool } = pg;
const sourcePath = resolve(process.argv[2] || 'base de datos templates.xlsx');
const sourceFile = basename(sourcePath);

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

function lineFromSheet(sheetName) {
  const match = String(sheetName).match(/l\s*0?(\d{1,2})/i);
  return match ? `L${Number(match[1])}` : String(sheetName).toUpperCase();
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
    const line = lineFromSheet(sheetName);
    for (let index = headerIndex + 1; index < rows.length; index += 1) {
      const raw = rows[index];
      if (!raw.some(cell => text(cell))) continue;
      const data = rowObject(headers, raw);
      const model = text(data.Model);
      const templateName = text(data.Name);
      if (!model && !templateName) continue;
      records.push({
        line,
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
    const client = await pool.connect();
    try {
      await client.query('begin');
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
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
    const { rows } = await pool.query(
      `select count(*)::int as total,
        count(distinct line)::int as lines,
        count(distinct model_base_normalized)::int as models
       from aoi_template_library
       where deleted_at is null`
    );
    console.log(`Imported ${records.length} template rows from ${sourceFile}.`);
    console.log(`Database now has ${rows[0].total} rows, ${rows[0].models} base models, ${rows[0].lines} lines.`);
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
