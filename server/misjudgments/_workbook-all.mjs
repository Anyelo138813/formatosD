import fs from 'node:fs';
import path from 'node:path';
import xlsx from 'xlsx';

const DEFAULT_WORKBOOK = path.resolve('BASE DE DATOS', 'AOI Misjudgment Report.xlsx');
const cache = new Map();

const SHEET_CONFIGS = {
  daily: { sheetName: 'For DAY 2026', headerRowIndex: 0, dataStartRowIndex: 1, labelStartColumnIndex: 4 },
  weekly: { sheetName: 'For week 2026', headerRowIndex: 1, dataStartRowIndex: 2, labelStartColumnIndex: 4 },
  monthly: { sheetName: 'for Month 2026', headerRowIndex: 0, dataStartRowIndex: 1, labelStartColumnIndex: 4 }
};

const MONTH_INDEX = new Map([
  ['junary', 1],
  ['january', 1],
  ['february', 2],
  ['march', 3],
  ['april', 4],
  ['may', 5],
  ['june', 6],
  ['july', 7],
  ['agosth', 8],
  ['august', 8],
  ['september', 9],
  ['october', 10],
  ['november', 11],
  ['december', 12]
]);

function cellText(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function excelSerialToDate(serial) {
  if (!Number.isFinite(serial)) return null;
  const utcDays = Math.floor(serial - 25569);
  return new Date(utcDays * 86400 * 1000).toISOString().slice(0, 10);
}

function parseDateLabel(label) {
  if (typeof label === 'number') return excelSerialToDate(label);
  const raw = cellText(label);
  const match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]) < 100 ? 2000 + Number(match[3]) : Number(match[3]);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseWeeklyStartDate(label) {
  const match = cellText(label).match(/^(\d{1,2})-\d{1,2}\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  return `${match[3]}-${String(match[2]).padStart(2, '0')}-${String(match[1]).padStart(2, '0')}`;
}

function parseMonthDate(label) {
  const month = MONTH_INDEX.get(cellText(label).toLowerCase());
  return month ? `2026-${String(month).padStart(2, '0')}-01` : null;
}

function periodLabel(periodType, label) {
  if (periodType === 'daily') return parseDateLabel(label) || cellText(label);
  if (periodType === 'monthly') return parseMonthDate(label)?.slice(0, 7) || cellText(label);
  return cellText(label);
}

function normalizePercent(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value <= 1 ? value * 100 : value;
  }
  const raw = String(value).trim();
  if (!raw) return null;
  const hasPercent = raw.includes('%');
  const parsed = Number(raw.replace('%', '').replace('$', '').replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(parsed)) return null;
  return hasPercent ? parsed : parsed <= 1 ? parsed * 100 : parsed;
}

export function readWorkbookAllLine(periodType) {
  const config = SHEET_CONFIGS[periodType];
  if (!config || !fs.existsSync(DEFAULT_WORKBOOK)) return null;
  const stat = fs.statSync(DEFAULT_WORKBOOK);
  const cacheKey = `${periodType}:${stat.mtimeMs}:${stat.size}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const workbook = xlsx.readFile(DEFAULT_WORKBOOK, { cellDates: false, raw: true });
  const sheet = workbook.Sheets[config.sheetName];
  if (!sheet) return null;
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, raw: true, blankrows: false });
  const header = rows[config.headerRowIndex] || [];
  const labels = header.slice(config.labelStartColumnIndex);
  const allRow = rows.slice(config.dataStartRowIndex).find((row) => cellText(row?.[0]).toUpperCase() === 'ALL');
  if (!allRow) return null;
  const dates = [];
  const data = [];
  const byLabel = new Map();
  labels.forEach((label, index) => {
    const normalizedLabel = periodLabel(periodType, label);
    const value = normalizePercent(allRow[config.labelStartColumnIndex + index]);
    if (!normalizedLabel || value === null || value === 0) return;
    byLabel.set(normalizedLabel, Number(value.toFixed(6)));
  });
  [...byLabel.entries()].sort(([a], [b]) => a.localeCompare(b)).forEach(([date, value]) => {
    dates.push(date);
    data.push(value);
  });
  const result = {
    target: normalizePercent(allRow[2]),
    dates,
    data
  };
  cache.set(cacheKey, result);
  return result;
}
