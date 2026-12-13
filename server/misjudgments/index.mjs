import {
  asNumber,
  asText,
  assertDate,
  assertLine,
  json,
  methodNotAllowed,
  publicMisjudgmentRow,
  readJson,
  requireMutationAuth,
  stableRecordId,
  withApi
} from '../_utils.mjs';

function listQuery(query) {
  const where = ['deleted_at is null'];
  const values = [];
  const add = (sql, value) => {
    values.push(value);
    where.push(sql.replace('?', `$${values.length}`));
  };

  if (query.get('period_type')) add('period_type = ?', query.get('period_type'));
  if (query.get('period_label')) {
    if ((query.get('period_type') || '') === 'daily') {
      values.push(query.get('period_label'));
      where.push(`(period_label = $${values.length} or record_date = $${values.length}::date)`);
    } else {
      add('period_label = ?', query.get('period_label'));
    }
  }
  if (query.get('from')) add('record_date >= ?', query.get('from'));
  if (query.get('to')) add('record_date <= ?', query.get('to'));
  if (query.get('line')) add('line = ?', query.get('line').toUpperCase());
  if (query.get('shift')) add('shift = ?', query.get('shift'));
  if (query.get('responsible')) add('responsible = ?', query.get('responsible'));
  if (query.get('status') === 'pending') {
    where.push(`misjudgment_rate is null and not exists (
      select 1 from misjudgment_records done
      where done.deleted_at is null
        and done.misjudgment_rate is not null
        and done.period_type = misjudgment_records.period_type
        and done.line = misjudgment_records.line
        and (
          done.period_label = misjudgment_records.period_label
          or (
            done.period_type = 'daily'
            and done.record_date is not null
            and misjudgment_records.record_date is not null
            and done.record_date = misjudgment_records.record_date
          )
        )
    )`);
  }
  if (query.get('status') === 'completed') where.push('misjudgment_rate is not null');

  return { where, values };
}

function validatePayload(body, existing = {}) {
  const periodType = asText(body.period_type || existing.period_type || 'daily');
  if (!['daily', 'weekly', 'monthly'].includes(periodType)) throw new Error('Invalid period_type');
  const line = assertLine(body.line ?? existing.line, { allowAll: true });
  const recordDate = body.record_date || existing.record_date ? assertDate(body.record_date || existing.record_date, 'record_date') : null;
  const periodLabel = asText(body.period_label || existing.period_label || recordDate);
  if (!periodLabel) throw new Error('period_label is required');

  const productionQuantity = asNumber(body.production_quantity ?? existing.production_quantity);
  const ngQuantity = asNumber(body.ng_quantity ?? existing.ng_quantity);
  const misjudgmentQuantity = asNumber(body.misjudgment_quantity ?? existing.misjudgment_quantity);
  const target = asNumber(body.target ?? existing.target);
  let misjudgmentRate = asNumber(body.misjudgment_rate ?? existing.misjudgment_rate);

  for (const [field, value] of Object.entries({ productionQuantity, ngQuantity, misjudgmentQuantity, target, misjudgmentRate })) {
    if (value !== null && value < 0) throw new Error(`${field} cannot be negative`);
  }
  if (productionQuantity !== null && misjudgmentQuantity !== null && misjudgmentQuantity > productionQuantity) {
    throw new Error('misjudgment_quantity cannot be greater than production_quantity');
  }
  if (misjudgmentRate === null && productionQuantity && misjudgmentQuantity !== null) {
    misjudgmentRate = Number(((misjudgmentQuantity / productionQuantity) * 100).toFixed(6));
  }

  return {
    record_date: recordDate,
    period_type: periodType,
    period_label: periodLabel,
    shift: asText(body.shift ?? existing.shift),
    line,
    metric_label: asText(body.metric_label ?? existing.metric_label) || 'NG Rate',
    internal_model: asText(body.internal_model ?? existing.internal_model),
    external_model: asText(body.external_model ?? existing.external_model),
    destination: asText(body.destination ?? existing.destination),
    production_quantity: productionQuantity,
    ng_quantity: ngQuantity,
    misjudgment_quantity: misjudgmentQuantity,
    misjudgment_rate: misjudgmentRate,
    target,
    responsible: asText(body.responsible ?? existing.responsible),
    comments: asText(body.comments ?? existing.comments),
    source: asText(body.source ?? existing.source) || 'web'
  };
}

async function closePendingDuplicates(pool, payload, keepId) {
  const values = [
    payload.period_type,
    payload.line,
    payload.period_label,
    keepId || null
  ];
  await pool.query(
    `update misjudgment_records
     set deleted_at = now(), updated_at = now()
     where deleted_at is null
       and period_type = $1
       and line = $2
       and period_label = $3
       and misjudgment_rate is null
       and ($4::uuid is null or id <> $4::uuid)`,
    values
  );
}

async function handleGet(req, res, pool) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const { where, values } = listQuery(url.searchParams);
  const limit = Math.min(asNumber(url.searchParams.get('limit')) || 500, 5000);
  values.push(limit);
  const { rows } = await pool.query(
    `select * from (
       select distinct on (period_type, line, period_label) *
       from misjudgment_records
       where ${where.join(' and ')}
       order by
         period_type,
         line,
         period_label,
         (misjudgment_rate is not null) desc,
         (source = 'web') desc,
         updated_at desc,
         created_at desc
     ) deduped
     order by
       record_date nulls last,
       period_type,
       case when line = 'ALL' then 14 else substring(line from 2)::int end
     limit $${values.length}`,
    values
  );
  return json(res, 200, { ok: true, rows: rows.map(publicMisjudgmentRow) });
}

async function handlePost(req, res, pool) {
  const auth = requireMutationAuth(req, res);
  if (auth) return auth;
  const payload = validatePayload(await readJson(req));
  const recordId = stableRecordId('MIS', [payload.source, payload.period_type, payload.line, payload.period_label]);
  const completed = await pool.query(
    `update misjudgment_records set
      record_date = $1,
      shift = $2,
      metric_label = $3,
      internal_model = $4,
      external_model = $5,
      destination = $6,
      production_quantity = $7,
      ng_quantity = $8,
      misjudgment_quantity = $9,
      misjudgment_rate = $10,
      target = coalesce($11, target),
      responsible = $12,
      comments = $13,
      updated_at = now()
     where id = (
       select id from misjudgment_records
       where deleted_at is null
         and period_type = $14
         and line = $15
         and period_label = $16
         and misjudgment_rate is not null
       order by source = 'web' desc, updated_at desc
       limit 1
     )
     returning *`,
    [
      payload.record_date,
      payload.shift,
      payload.metric_label,
      payload.internal_model,
      payload.external_model,
      payload.destination,
      payload.production_quantity,
      payload.ng_quantity,
      payload.misjudgment_quantity,
      payload.misjudgment_rate,
      payload.target,
      payload.responsible,
      payload.comments,
      payload.period_type,
      payload.line,
      payload.period_label
    ]
  );
  if (completed.rows[0]) {
    await closePendingDuplicates(pool, payload, completed.rows[0].id);
    return json(res, 201, { ok: true, row: publicMisjudgmentRow(completed.rows[0]) });
  }
  const pending = await pool.query(
    `update misjudgment_records set
      record_date = $1,
      shift = $2,
      metric_label = $3,
      internal_model = $4,
      external_model = $5,
      destination = $6,
      production_quantity = $7,
      ng_quantity = $8,
      misjudgment_quantity = $9,
      misjudgment_rate = $10,
      target = coalesce($11, target),
      responsible = $12,
      comments = $13,
      updated_at = now()
     where id = (
       select id from misjudgment_records
       where deleted_at is null
         and period_type = $14
         and line = $15
         and period_label = $16
         and misjudgment_rate is null
       order by source = 'generated:weekday-calendar-2026' desc, created_at asc
       limit 1
     )
     returning *`,
    [
      payload.record_date,
      payload.shift,
      payload.metric_label,
      payload.internal_model,
      payload.external_model,
      payload.destination,
      payload.production_quantity,
      payload.ng_quantity,
      payload.misjudgment_quantity,
      payload.misjudgment_rate,
      payload.target,
      payload.responsible,
      payload.comments,
      payload.period_type,
      payload.line,
      payload.period_label
    ]
  );
  if (pending.rows[0]) {
    await closePendingDuplicates(pool, payload, pending.rows[0].id);
    return json(res, 201, { ok: true, row: publicMisjudgmentRow(pending.rows[0]) });
  }
  const { rows } = await pool.query(
    `insert into misjudgment_records (
      record_id, record_date, period_type, period_label, shift, line, metric_label,
      internal_model, external_model, destination, production_quantity, ng_quantity,
      misjudgment_quantity, misjudgment_rate, target, responsible, comments, source, source_row_id
    ) values (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19
    )
    on conflict (record_id) do update set
      record_date = excluded.record_date,
      period_type = excluded.period_type,
      period_label = excluded.period_label,
      shift = excluded.shift,
      line = excluded.line,
      metric_label = excluded.metric_label,
      internal_model = excluded.internal_model,
      external_model = excluded.external_model,
      destination = excluded.destination,
      production_quantity = excluded.production_quantity,
      ng_quantity = excluded.ng_quantity,
      misjudgment_quantity = excluded.misjudgment_quantity,
      misjudgment_rate = excluded.misjudgment_rate,
      target = excluded.target,
      responsible = excluded.responsible,
      comments = excluded.comments,
      source = excluded.source,
      source_row_id = excluded.source_row_id,
      updated_at = now(),
      deleted_at = null
    returning *`,
    [
      recordId,
      payload.record_date,
      payload.period_type,
      payload.period_label,
      payload.shift,
      payload.line,
      payload.metric_label,
      payload.internal_model,
      payload.external_model,
      payload.destination,
      payload.production_quantity,
      payload.ng_quantity,
      payload.misjudgment_quantity,
      payload.misjudgment_rate,
      payload.target,
      payload.responsible,
      payload.comments,
      payload.source,
      recordId
    ]
  );
  await closePendingDuplicates(pool, payload, rows[0].id);
  return json(res, 201, { ok: true, row: publicMisjudgmentRow(rows[0]) });
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method === 'GET') return handleGet(request, response, pool);
    if (request.method === 'POST') return handlePost(request, response, pool);
    return methodNotAllowed(response, ['GET', 'POST']);
  }, req, res);
}
