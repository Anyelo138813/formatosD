// Validate small revision manifests before reusing large datasets. No timers or
// background downloads: validation happens only when a screen requests data.
export const MATERIAL_SUMMARY_FIELDS = [
  'internalModel','customerModel','rolling','order','orderNo','materialDeliveryMode',
  'efm_coverGroup_partNumber','efm_backPlane_partNumber','efm_tvSet_partNumber',
  'appliesEfm','appliesSap','appliesPfa','appliesQm',
  'efmReturnStatus','efmReturnDate','sapReturnStatus','sapReturnDate','pfaReturnStatus','pfaReturnDate','pfaReturnSignature','pfaReturnEvidenceCaptured','qmReturnStatus','qmReturnDate',
  'efmComments','sapComments','pfaComments','qmComments',
  'sapNpiSignature','sapReturnSignature','efmNpiSignature','efmDeliveryEfmSignature','pfaNpiSignature','pfaSignature',
  'qmNpiSignature','qmDeliveryQmSignature'
];
export const MATERIAL_SUMMARY_SELECT = [
  'id,report_number,status,rolling,internal_model,customer_model,line,trial_date,current_version,created_at,updated_at',
  ...MATERIAL_SUMMARY_FIELDS.map(field=>`summary_${field}:form_data->${field}`)
].join(',');

export function materialSummaryValues(report) {
  return Object.fromEntries(MATERIAL_SUMMARY_FIELDS
    .filter(field=>report[`summary_${field}`]!=null)
    .map(field=>[field,report[`summary_${field}`]]));
}

export async function readAllPages(makeQuery, pageSize = 500) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const result = await makeQuery().range(offset, offset + pageSize - 1);
    if (result.error) throw result.error;
    rows.push(...result.data);
    if (result.data.length < pageSize) return rows;
  }
}

export async function validatedRead({key, revision, load, read, write, force = false, now = Date.now, maxAge = 30 * 60 * 1000}) {
  const run = async () => {
    // Storage may be unavailable/full; that must never prevent online use.
    const cached = await read(key).catch(() => null);
    let stamp;
    try { stamp = JSON.stringify(await revision()); }
    catch { return load(); } // Preserve normal error/offline handling.
    if (!force && cached && cached.stamp === stamp && now() - cached.savedAt < maxAge) {
      return cached.value;
    }
    const value = await load();
    if (value != null && !value.offline) {
      await write(key, {stamp, savedAt: now(), value}).catch(() => {});
    }
    return value;
  };
  // Same-origin frames/tabs share IndexedDB; serialize the first full download.
  return globalThis.navigator?.locks
    ? navigator.locks.request(`validated:${key}`, run)
    : run();
}
