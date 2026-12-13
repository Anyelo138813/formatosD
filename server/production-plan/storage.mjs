import crypto from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getR2Client } from '../../lib/r2.mjs';
import { requiredEnv } from '../../lib/env.mjs';

const allowedAdjustmentFields = new Set([
  'line', 'materialType', 'destination', 'brand', 'peDoc', 'orderQty', 'planQuantity',
  'productionDate', 'workOrderNo', 'plannedStartTime', 'plannedEndTime', 'orderRemarks',
  'priority', 'productionStatus', 'planningStatus', 'scheduleStatus', 'remark'
]);

const jsonStable = (value) => {
  if (Array.isArray(value)) return value.map(jsonStable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, jsonStable(value[key])]));
  }
  return value === '' ? null : value;
};

const fingerprint = (value) => crypto.createHash('sha256').update(JSON.stringify(jsonStable(value))).digest('hex');
const normalizeBase = (value) => String(value || '').trim().toUpperCase();
const asText = (value) => value === null || value === undefined ? '' : String(value).trim();

function sourceFile(row) {
  return {
    id: row.source_id,
    version: row.version,
    original_name: row.original_name,
    size_bytes: row.size_bytes,
    storage_bucket: row.storage_bucket,
    storage_path: row.storage_path
  };
}

export function publicImport(row) {
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    source_file_version_id: row.source_file_version_id,
    source_file_versions: sourceFile(row),
    sourceVersion: row.version,
    fileName: row.original_name,
    sizeBytes: Number(row.size_bytes) || 0,
    source_row_count: row.source_row_count,
    data_row_count: row.data_row_count,
    auxiliary_row_count: row.auxiliary_row_count,
    blank_row_count: row.blank_row_count,
    new_count: row.new_count,
    modified_count: row.modified_count,
    unchanged_count: row.unchanged_count,
    absent_count: row.absent_count,
    rejected_count: row.rejected_count,
    conflict_count: row.conflict_count,
    blocking_conflict_count: row.blocking_conflict_count,
    manual_adjustment_warning_count: row.manual_adjustment_warning_count,
    conflicts: Array.isArray(row.conflicts) ? row.conflicts : [],
    created_at: row.created_at,
    updated_at: row.updated_at,
    applied_at: row.applied_at,
    cancelled_at: row.cancelled_at,
    failure_message: row.failure_message
  };
}

export function rowToApp(row, schedules = []) {
  const value = row.effective_data || row.imported_data || {};
  const imported = row.imported_data || {};
  return {
    id: row.id,
    sourceFileVersionId: row.source_file_version_id,
    basePlanNumber: row.base_plan_number || value.basePlanNumber || '',
    line: value.line || '',
    rolling: row.order_no || value.orderNo || '',
    orderNo: row.order_no || value.orderNo || '',
    materialCode: value.materialCode || '',
    sku: value.sku || '',
    internalModel: value.internalModel || value.fgModel || '',
    customerModel: value.customerModel || value.fgModel || '',
    materialType: value.materialType || value.packagingMethod || '',
    destination: value.destination || '',
    brand: value.brand || '',
    peDoc: value.peDoc || '',
    orderQty: value.orderQty,
    planQuantity: value.planQuantity,
    productionDate: value.productionDate || '',
    workOrderNo: value.workOrderNo || '',
    plannedStartTime: value.plannedStartTime || '',
    plannedEndTime: value.plannedEndTime || '',
    schedules: schedules.map((schedule) => ({
      date: schedule.schedule_date,
      shift: schedule.shift === 'night' ? 'Night' : 'Day',
      quantity: Number(schedule.quantity),
      sourceColumn: schedule.source_column || ''
    })),
    raw: value,
    importedRaw: imported,
    manualAdjustments: row.manual_adjustments || {},
    isActive: row.is_active !== false
  };
}

export async function activePlan(pool) {
  const active = await pool.query(`select * from production_plan_sources where is_active order by version desc limit 1`);
  const source = active.rows[0];
  if (!source) return null;
  const rows = await pool.query(
    `select * from production_plan_rows where source_file_version_id=$1 and is_active order by order_no nulls last, base_plan_number`,
    [source.id]
  );
  const schedules = rows.rows.length
    ? await pool.query(
      `select * from production_plan_schedule_values where row_id = any($1::uuid[]) order by row_id, schedule_date, shift`,
      [rows.rows.map((row) => row.id)]
    )
    : { rows: [] };
  const byRow = new Map();
  for (const schedule of schedules.rows) {
    if (!byRow.has(schedule.row_id)) byRow.set(schedule.row_id, []);
    byRow.get(schedule.row_id).push(schedule);
  }
  return {
    rows: rows.rows.map((row) => rowToApp(row, byRow.get(row.id) || [])),
    source: 'neon-r2',
    metadata: {
      fileId: source.id,
      fileName: source.original_name,
      uploadedAt: source.created_at,
      version: source.version,
      storage: 'r2'
    }
  };
}

async function nextVersion(client) {
  const { rows } = await client.query('select coalesce(max(version),0)+1 as version from production_plan_sources');
  return Number(rows[0].version) || 1;
}

async function importRow(client, id) {
  const { rows } = await client.query(
    `select i.*, s.id as source_id, s.version, s.original_name, s.size_bytes, s.storage_bucket, s.storage_path
       from production_plan_imports i
       join production_plan_sources s on s.id=i.source_file_version_id
      where i.id=$1`,
    [id]
  );
  return rows[0] || null;
}

export async function getImport(pool, id) {
  return publicImport(await importRow(pool, id));
}

export async function pendingImport(pool) {
  const { rows } = await pool.query(
    `select i.*, s.id as source_id, s.version, s.original_name, s.size_bytes, s.storage_bucket, s.storage_path
       from production_plan_imports i
       join production_plan_sources s on s.id=i.source_file_version_id
      where i.status in ('uploaded','invalid','ready','failed')
      order by i.created_at desc limit 1`
  );
  return publicImport(rows[0]);
}

function validateParsed(parsed) {
  const stagingRows = Array.isArray(parsed?.stagingRows) ? parsed.stagingRows : [];
  const dataRows = stagingRows.filter((row) => row.rowKind === 'data');
  if (!dataRows.length) throw Object.assign(new Error('El plan no contiene registros validos.'), { statusCode: 400 });
  if (Buffer.byteLength(JSON.stringify(stagingRows)) > 8 * 1024 * 1024) {
    throw Object.assign(new Error('El plan es demasiado grande para procesarse en una sola carga.'), { statusCode: 413 });
  }
  return stagingRows;
}

function buildConflicts(stagingRows, activeRows) {
  const conflicts = [];
  const baseCounts = new Map();
  for (const row of stagingRows.filter((item) => item.rowKind === 'data')) {
    const base = normalizeBase(row.basePlanNumber);
    if (base) baseCounts.set(base, (baseCounts.get(base) || 0) + 1);
  }
  for (const row of stagingRows) {
    if (row.rowKind === 'rejected') {
      conflicts.push({
        conflict_type: 'missing_identity',
        severity: 'warning',
        field_name: row.basePlanNumber ? 'orderNo' : 'basePlanNumber',
        details: { sourceRow: row.sourceRowNumber }
      });
    }
    if (row.rowKind === 'data' && baseCounts.get(normalizeBase(row.basePlanNumber)) > 1) {
      conflicts.push({
        conflict_type: 'duplicate_base_plan',
        severity: 'blocking',
        field_name: 'basePlanNumber',
        new_value: row.basePlanNumber,
        details: { sourceRow: row.sourceRowNumber }
      });
    }
  }
  for (const row of stagingRows.filter((item) => item.rowKind === 'data')) {
    const current = activeRows.get(normalizeBase(row.basePlanNumber));
    if (!current) continue;
    const previous = current.imported_data || {};
    for (const field of ['materialCode', 'internalModel', 'customerModel', 'destination']) {
      const oldValue = asText(previous[field]);
      const newValue = asText(row.canonical?.[field]);
      if (oldValue && newValue && oldValue !== newValue) {
        conflicts.push({
          conflict_type: field === 'materialCode' ? 'incompatible_material_change' : field === 'destination' ? 'incompatible_destination_change' : 'incompatible_model_change',
          severity: 'warning',
          field_name: field,
          old_value: oldValue,
          new_value: newValue,
          details: { sourceRow: row.sourceRowNumber, basePlanNumber: row.basePlanNumber }
        });
      }
    }
  }
  return conflicts;
}

export async function stageImport(req, pool, body) {
  const stagingRows = validateParsed(body.parsed);
  const file = body.file || {};
  const bytes = Buffer.from(String(file.base64 || ''), 'base64');
  if (!bytes.length || bytes.length > 50 * 1024 * 1024) throw Object.assign(new Error('Archivo de Production Plan invalido.'), { statusCode: 400 });
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const bucket = requiredEnv('R2_BUCKET_NAME');
  const client = await pool.connect();
  const storage = getR2Client();
  let uploadedKey = '';
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))', ['production-plan']);
    const version = await nextVersion(client);
    uploadedKey = `source-files/production-plan/v${version}/${crypto.randomUUID()}-${String(file.name || 'production-plan.xlsx').replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    await storage.send(new PutObjectCommand({
      Bucket: bucket,
      Key: uploadedKey,
      Body: bytes,
      ContentType: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }));

    const active = await client.query(`select * from production_plan_rows where is_active`);
    const activeByBase = new Map(active.rows.map((row) => [normalizeBase(row.base_plan_number), row]));
    const conflicts = buildConflicts(stagingRows, activeByBase);
    const dataRows = stagingRows.filter((row) => row.rowKind === 'data');
    const activeBases = new Set(activeByBase.keys());
    const incomingBases = new Set(dataRows.map((row) => normalizeBase(row.basePlanNumber)));
    let newCount = 0, modifiedCount = 0, unchangedCount = 0;
    for (const row of dataRows) {
      const previous = activeByBase.get(normalizeBase(row.basePlanNumber));
      if (!previous) newCount++;
      else if (previous.row_fingerprint === fingerprint(row.canonical)) unchangedCount++;
      else modifiedCount++;
    }
    const absentCount = [...activeBases].filter((base) => !incomingBases.has(base)).length;
    const blocking = conflicts.filter((conflict) => conflict.severity === 'blocking').length;
    const status = blocking ? 'invalid' : 'ready';
    const source = await client.query(
      `insert into production_plan_sources
        (version,status,storage_bucket,storage_path,original_name,mime_type,size_bytes,sha256,sheet_name,header_row,header_depth,source_data,imported_count,duplicate_count,rejected_count)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       returning *`,
      [version, status, bucket, uploadedKey, String(file.name || 'production-plan.xlsx'), file.type || null, bytes.length, hash,
        body.parsed.sheetName || null, body.parsed.headerRow || null, body.parsed.headerDepth || null,
        JSON.stringify({ headers: body.parsed.headers || [], unrecognizedColumns: body.parsed.unrecognizedColumns || [] }),
        dataRows.length, conflicts.filter((item) => item.conflict_type === 'duplicate_base_plan').length, stagingRows.filter((row) => row.rowKind === 'rejected').length]
    );
    const inserted = await client.query(
      `insert into production_plan_imports
        (source_file_version_id,status,source_row_count,data_row_count,auxiliary_row_count,blank_row_count,new_count,modified_count,unchanged_count,absent_count,rejected_count,conflict_count,blocking_conflict_count,parsed_data,conflicts,validation_summary)
       values ($1,$2,$3,$4,$5,0,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       returning id`,
      [source.rows[0].id, status, stagingRows.length, dataRows.length, stagingRows.filter((row) => row.rowKind === 'auxiliary').length,
        newCount, modifiedCount, unchangedCount, absentCount, stagingRows.filter((row) => row.rowKind === 'rejected').length,
        conflicts.length, blocking, JSON.stringify({ stagingRows }), JSON.stringify(conflicts), JSON.stringify({ validatedAt: new Date().toISOString() })]
    );
    await client.query('commit');
    return publicImport(await importRow(pool, inserted.rows[0].id));
  } catch (error) {
    await client.query('rollback').catch(() => {});
    if (uploadedKey) await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: uploadedKey })).catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function applyImport(pool, id) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))', ['production-plan']);
    const imp = await client.query(`select * from production_plan_imports where id=$1 for update`, [id]);
    const row = imp.rows[0];
    if (!row) throw Object.assign(new Error('Importacion no encontrada'), { statusCode: 404 });
    if (row.status === 'applied') {
      await client.query('commit');
      return { alreadyApplied: true, status: 'applied', plan: await activePlan(pool) };
    }
    if (row.status !== 'ready') throw Object.assign(new Error(`La importacion no esta lista; estado actual: ${row.status}`), { statusCode: 409 });
    await client.query(`update production_plan_imports set status='applying', updated_at=now() where id=$1`, [id]);
    const active = await client.query(`select * from production_plan_rows where is_active`);
    const activeByBase = new Map(active.rows.map((item) => [normalizeBase(item.base_plan_number), item]));
    const stagingRows = Array.isArray(row.parsed_data?.stagingRows) ? row.parsed_data.stagingRows : [];
    const dataRows = stagingRows.filter((item) => item.rowKind === 'data');
    await client.query(`update production_plan_sources set is_active=false where is_active`);
    await client.query(`update production_plan_rows set is_active=false where is_active`);
    for (const item of dataRows) {
      const previous = activeByBase.get(normalizeBase(item.basePlanNumber));
      const adjustments = previous?.manual_adjustments || {};
      const effective = { ...(item.canonical || {}), ...adjustments };
      const inserted = await client.query(
        `insert into production_plan_rows
          (source_file_version_id,source_row_number,order_no,base_plan_number,is_active,imported_data,effective_data,manual_adjustments,row_fingerprint)
         values ($1,$2,$3,$4,true,$5,$6,$7,$8)
         returning id`,
        [row.source_file_version_id, item.sourceRowNumber, item.orderNo || item.rolling || null, item.basePlanNumber,
          JSON.stringify(item.canonical || {}), JSON.stringify(effective), JSON.stringify(adjustments), fingerprint(item.canonical || {})]
      );
      const schedules = Array.isArray(item.schedules) ? item.schedules : [];
      for (const schedule of schedules) {
        await client.query(
          `insert into production_plan_schedule_values (row_id,schedule_date,shift,quantity,source_column)
           values ($1,$2,$3,$4,$5)
           on conflict (row_id,schedule_date,shift) do nothing`,
          [inserted.rows[0].id, schedule.date, String(schedule.shift || '').toLowerCase() === 'night' ? 'night' : 'day', Number(schedule.quantity), schedule.sourceColumn || null]
        );
      }
    }
    for (const item of stagingRows.filter((entry) => entry.rowKind === 'auxiliary')) {
      await client.query(
        `insert into production_plan_auxiliary_rows
          (source_file_version_id,sheet_name,source_row_number,line,row_type,canonical_data,raw_data,row_fingerprint)
         values ($1,$2,$3,$4,$5,$6,$7,$8)
         on conflict (source_file_version_id,sheet_name,source_row_number) do nothing`,
        [row.source_file_version_id, row.parsed_data.sheetName || 'Sheet1', item.sourceRowNumber, item.line || null, item.auxiliaryType, JSON.stringify(item.canonical || {}), JSON.stringify(item.raw || {}), fingerprint(item.canonical || {})]
      );
    }
    await client.query(`update production_plan_sources set is_active=true,status='applied',updated_at=now() where id=$1`, [row.source_file_version_id]);
    const applied = await client.query(
      `update production_plan_imports set status='applied',applied_at=now(),updated_at=now() where id=$1 returning *`,
      [id]
    );
    await client.query('commit');
    return { ...publicImport(await importRow(pool, applied.rows[0].id)), alreadyApplied: false, plan: await activePlan(pool) };
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function cancelImport(pool, id) {
  const updated = await pool.query(
    `update production_plan_imports
        set status='cancelled',cancelled_at=now(),updated_at=now()
      where id=$1 and status in ('uploaded','invalid','ready','failed')
      returning id`,
    [id]
  );
  if (!updated.rows[0]) throw Object.assign(new Error('No fue posible cancelar esta importacion.'), { statusCode: 409 });
  return getImport(pool, id);
}

export async function saveAdjustment(pool, rowId, fieldName, adjustedValue, reason) {
  if (!allowedAdjustmentFields.has(fieldName)) throw Object.assign(new Error('Campo de ajuste no permitido.'), { statusCode: 400 });
  if (!String(reason || '').trim()) throw Object.assign(new Error('Escribe el motivo del ajuste.'), { statusCode: 400 });
  const fieldValue = ['orderQty', 'planQuantity'].includes(fieldName)
    ? (adjustedValue === '' || adjustedValue === null || adjustedValue === undefined ? null : Number(adjustedValue))
    : (adjustedValue === '' ? null : String(adjustedValue).trim());
  if (['orderQty', 'planQuantity'].includes(fieldName) && fieldValue !== null && !Number.isFinite(fieldValue)) {
    throw Object.assign(new Error('El ajuste debe ser numerico.'), { statusCode: 400 });
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    const current = await client.query('select * from production_plan_rows where id=$1 and is_active for update', [rowId]);
    const row = current.rows[0];
    if (!row) throw Object.assign(new Error('Registro de Production Plan no encontrado.'), { statusCode: 404 });
    await client.query(`update production_plan_manual_adjustments set is_active=false,updated_at=now() where row_id=$1 and field_name=$2 and is_active`, [rowId, fieldName]);
    const valueJson = JSON.stringify(fieldValue);
    await client.query(
      `insert into production_plan_manual_adjustments (row_id,field_name,adjusted_value,reason)
       values ($1,$2,$3::jsonb,$4)`,
      [rowId, fieldName, valueJson, String(reason).trim()]
    );
    const adjustments = { ...(row.manual_adjustments || {}), [fieldName]: fieldValue };
    const effective = { ...(row.imported_data || {}), ...adjustments };
    const saved = await client.query(
      `update production_plan_rows set manual_adjustments=$2,effective_data=$3,updated_at=now() where id=$1 returning *`,
      [rowId, JSON.stringify(adjustments), JSON.stringify(effective)]
    );
    await client.query('commit');
    return saved.rows[0];
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function retireAdjustment(pool, rowId, fieldName) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const current = await client.query('select * from production_plan_rows where id=$1 and is_active for update', [rowId]);
    const row = current.rows[0];
    if (!row) throw Object.assign(new Error('Registro de Production Plan no encontrado.'), { statusCode: 404 });
    await client.query(`update production_plan_manual_adjustments set is_active=false,updated_at=now() where row_id=$1 and field_name=$2 and is_active`, [rowId, fieldName]);
    const adjustments = { ...(row.manual_adjustments || {}) };
    delete adjustments[fieldName];
    const effective = { ...(row.imported_data || {}), ...adjustments };
    const saved = await client.query(
      `update production_plan_rows set manual_adjustments=$2,effective_data=$3,updated_at=now() where id=$1 returning *`,
      [rowId, JSON.stringify(adjustments), JSON.stringify(effective)]
    );
    await client.query('commit');
    return saved.rows[0];
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
