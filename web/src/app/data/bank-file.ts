/**
 * Reading bank statement files exported from internet banking or Excel.
 *  - CSV: comma, semicolon or tab separated; quoted fields; UTF-8 with or without BOM.
 *  - XLSX: the first worksheet, read with the browser's own zip decompression
 *    (no third-party library).
 * Everything here runs in the browser and returns a grid of strings.
 */

export type Grid = string[][];

export type Field = 'date' | 'description' | 'reference' | 'debit' | 'credit' | 'amount' | 'balance';
export type Mapping = Partial<Record<Field, number>>;
export type DateFormat = 'DMY' | 'MDY' | 'YMD';

export interface StatementLineInput {
  date: string;        // YYYY-MM-DD
  description: string;
  reference: string;
  debit: number;       // money out (positive)
  credit: number;      // money in (positive)
  balance: number | null;
  row: number;         // row number in the file, for error messages
}

export const MAX_ROWS = 5000;

/* ------------------------------- files ------------------------------- */

export async function readStatementFile(file: File): Promise<Grid> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xls')) {
    throw new Error('Old .xls files are not supported. In Excel choose File > Save As > CSV (Comma delimited) or Excel Workbook (.xlsx).');
  }
  if (file.size > 5 * 1024 * 1024) throw new Error('The file is larger than 5 MB. Export a shorter period.');
  if (name.endsWith('.xlsx')) return readXlsx(await file.arrayBuffer());
  return parseCsv(await file.text());
}

/** RFC 4180 CSV with delimiter detection (comma, semicolon or tab). */
export function parseCsv(text: string): Grid {
  text = text.replace(/^﻿/, '');
  const firstLine = text.slice(0, text.search(/\r?\n/) >>> 0 || text.length);
  const delim = [',', ';', '\t'].map((d) => ({ d, n: countOutsideQuotes(firstLine, d) })).sort((a, b) => b.n - a.n)[0];
  const sep = delim.n > 0 ? delim.d : ',';

  const rows: Grid = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((v) => v.trim())).filter((r) => r.some((v) => v !== ''));
}

function countOutsideQuotes(line: string, ch: string) {
  let n = 0, q = false;
  for (const c of line) { if (c === '"') q = !q; else if (c === ch && !q) n++; }
  return n;
}

/** First worksheet of an .xlsx file. */
export async function readXlsx(buf: ArrayBuffer): Promise<Grid> {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open .xlsx files. Save the statement as CSV in Excel and upload that.');
  const files = await unzip(buf, (n) => n === 'xl/sharedStrings.xml' || n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const xml = (n: string) => (files[n] ? new DOMParser().parseFromString(files[n], 'application/xml') : null);

  // Find the first sheet in workbook order.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = xml('xl/workbook.xml');
  const rels = xml('xl/_rels/workbook.xml.rels');
  const firstSheet = wb?.getElementsByTagName('sheet')[0];
  const rid = firstSheet?.getAttribute('r:id') ?? firstSheet?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  if (rid && rels) {
    const target = Array.from(rels.getElementsByTagName('Relationship')).find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target');
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
  }
  const sheet = xml(sheetPath) ?? xml(Object.keys(files).find((k) => k.startsWith('xl/worksheets/')) ?? '');
  if (!sheet) throw new Error('No worksheet found in this .xlsx file.');

  const shared: string[] = [];
  const sst = xml('xl/sharedStrings.xml');
  if (sst) for (const si of Array.from(sst.getElementsByTagName('si'))) shared.push(Array.from(si.getElementsByTagName('t')).map((t) => t.textContent ?? '').join(''));

  const grid: Grid = [];
  for (const r of Array.from(sheet.getElementsByTagName('row'))) {
    const out: string[] = [];
    for (const c of Array.from(r.getElementsByTagName('c'))) {
      const col = colIndex(c.getAttribute('r') ?? '') ?? out.length;
      const t = c.getAttribute('t');
      const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
      let val = v;
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = Array.from(c.getElementsByTagName('t')).map((x) => x.textContent ?? '').join('');
      else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      while (out.length < col) out.push('');
      out[col] = val.trim();
    }
    if (out.some((v) => v !== '')) grid.push(out);
    if (grid.length > MAX_ROWS + 50) break;
  }
  return grid;
}

function colIndex(ref: string): number | null {
  const m = /^([A-Z]+)/.exec(ref);
  if (!m) return null;
  return m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

/** Minimal zip reader: central directory + deflate via DecompressionStream. */
async function unzip(buf: ArrayBuffer, want: (name: string) => boolean): Promise<Record<string, string>> {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This does not look like an .xlsx file. Save it again from Excel, or use CSV.');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nlen));
    p += 46 + nlen + xlen + clen;
    if (!want(name)) continue;
    const lnlen = v.getUint16(local + 26, true), lxlen = v.getUint16(local + 28, true);
    const data = new Uint8Array(buf, local + 30 + lnlen + lxlen, csize);
    if (method === 0) out[name] = dec.decode(data);
    else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      out[name] = await new Response(stream).text();
    } else throw new Error('This .xlsx file uses an unsupported compression. Save it as CSV instead.');
  }
  return out;
}

/* ---------------------------- columns ---------------------------- */

const HINTS: Record<Field, RegExp> = {
  date: /^(txn|transaction|posting|post|value)?\s*\.?\s*date$|^date|^dt$/i,
  description: /desc|narration|particular|details|remark|transaction$/i,
  reference: /ref|cheque|chq|instrument|doc/i,
  debit: /debit|withdraw|dr\b|money out|paid out/i,
  credit: /credit|deposit|cr\b|money in|paid in|lodg/i,
  amount: /^amount|^amt|transaction amount/i,
  balance: /balance|bal\b/i,
};

/** Finds the header row (within the first 15 rows) and guesses which column is which. */
export function detectLayout(grid: Grid): { headerRow: number; mapping: Mapping } {
  let best = { headerRow: 0, mapping: {} as Mapping, score: -1 };
  for (let r = 0; r < Math.min(15, grid.length); r++) {
    const mapping: Mapping = {};
    grid[r].forEach((h, i) => {
      const label = h.trim();
      if (!label || /^[\d.,\-\s/]+$/.test(label)) return;
      for (const f of ['date', 'balance', 'debit', 'credit', 'amount', 'reference', 'description'] as Field[]) {
        if (mapping[f] === undefined && HINTS[f].test(label)) { mapping[f] = i; break; }
      }
    });
    // A "Value Date" next to a "Txn Date": keep the first date column.
    const score = Object.keys(mapping).length + (mapping.date !== undefined ? 2 : 0) + (mapping.debit !== undefined || mapping.amount !== undefined ? 1 : 0);
    if (score > best.score) best = { headerRow: r, mapping, score };
  }
  return { headerRow: best.headerRow, mapping: best.mapping };
}

/** Day-month or month-day: decided from the date column's values. */
export function guessDateFormat(values: string[]): DateFormat {
  let dmy = 0, mdy = 0;
  for (const v of values) {
    if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(v)) return 'YMD';
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(v);
    if (!m) continue;
    if (+m[1] > 12) dmy++;
    if (+m[2] > 12) mdy++;
  }
  return mdy > dmy ? 'MDY' : 'DMY'; // Sri Lankan banks use day/month
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function parseDate(raw: string, fmt: DateFormat): string | null {
  const v = raw.trim();
  if (!v) return null;
  // Excel serial date (from .xlsx).
  if (/^\d{5}(\.\d+)?$/.test(v)) {
    const n = Math.floor(Number(v));
    if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10);
  }
  let y: number, m: number, d: number;
  let r = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(v);
  if (r) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = /^(\d{1,2})[-/. ]([A-Za-z]{3})[A-Za-z]*[-/. ,]+(\d{2,4})/.exec(v))) {
    d = +r[1]; m = MONTHS.indexOf(r[2].toLowerCase()) + 1; y = +r[3];
  } else if ((r = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(v))) {
    [d, m] = fmt === 'MDY' ? [+r[2], +r[1]] : [+r[1], +r[2]];
    y = +r[3];
  } else return null;
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/** "1,250,000.00", "(5,000.00)", "Rs. 300", "250.00 Dr", "-75" → number; blank → 0. */
export function parseAmount(raw: string): number | null {
  let v = raw.trim();
  if (!v || v === '-') return 0;
  let neg = false;
  if (/^\(.*\)$/.test(v)) { neg = true; v = v.slice(1, -1); }
  if (/\bdr\.?$/i.test(v)) { neg = true; v = v.replace(/\bdr\.?$/i, ''); }
  v = v.replace(/\bcr\.?$/i, '').replace(/rs\.?|lkr/gi, '').replace(/[,\s]/g, '');
  if (v.startsWith('-')) { neg = !neg; v = v.slice(1); }
  if (!/^\d+(\.\d+)?$/.test(v)) return null;
  const n = Math.round(Number(v) * 100) / 100;
  return neg ? -n : n;
}

/** Turns rows into statement lines using the chosen mapping. Errors list rows that could not be read. */
export function toLines(grid: Grid, headerRow: number, mapping: Mapping, fmt: DateFormat) {
  const lines: StatementLineInput[] = [];
  const errors: string[] = [];
  const cell = (row: string[], f: Field) => (mapping[f] !== undefined ? row[mapping[f]!] ?? '' : '');
  for (let r = headerRow + 1; r < grid.length; r++) {
    const row = grid[r];
    const rawDate = cell(row, 'date');
    const date = parseDate(rawDate, fmt);
    if (!date) {
      // Skip footer and summary rows such as "Closing balance".
      if (rawDate || row.filter(Boolean).length > 2) errors.push(`Row ${r + 1}: "${rawDate || row.filter(Boolean).slice(0, 2).join(' ')}" is not a date, skipped.`);
      continue;
    }
    let debit = 0, credit = 0;
    if (mapping.amount !== undefined) {
      const a = parseAmount(cell(row, 'amount'));
      if (a === null) { errors.push(`Row ${r + 1}: amount "${cell(row, 'amount')}" is not a number.`); continue; }
      if (a < 0) debit = -a; else credit = a;
    } else {
      const dr = parseAmount(cell(row, 'debit'));
      const cr = parseAmount(cell(row, 'credit'));
      if (dr === null || cr === null) { errors.push(`Row ${r + 1}: debit or credit is not a number.`); continue; }
      debit = Math.abs(dr); credit = Math.abs(cr);
    }
    if (!debit && !credit) continue;
    const bal = mapping.balance !== undefined ? parseAmount(cell(row, 'balance')) : null;
    lines.push({ date, description: cell(row, 'description'), reference: cell(row, 'reference'), debit, credit, balance: bal, row: r + 1 });
    if (lines.length > MAX_ROWS) { errors.push(`Only the first ${MAX_ROWS} transactions were read.`); break; }
  }
  return { lines, errors };
}
