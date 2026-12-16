import { Injectable, NgZone, inject } from '@angular/core';
import { BRANCH_MANAGERS, buildSeed } from './seed';
import { ApiError } from './api-error';

/** The whole database is one JSON document in localStorage under this key. */
export const DB_KEY = 'sentinel.db.v1';
const COLLECTIONS = [
  'users', 'branches', 'warehouses', 'suppliers', 'parts', 'purchases', 'receipts', 'supplierInvoices', 'payments',
  'quotations', 'stockCounts', 'stockReturns', 'invoices', 'refunds', 'cashUps', 'alerts', 'auditLog', 'bankStatements',
];
const SCHEMA = 3;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = any;

/**
 * Browser database. Loads from localStorage once, keeps the object in memory,
 * and writes it back after every change. Another tab's changes are picked up
 * through the `storage` event.
 */
@Injectable({ providedIn: 'root' })
export class LocalStore {
  private state: Db | null = null;
  private zone = inject(NgZone);
  /** Incremented whenever another tab changes the data. */
  version = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === DB_KEY) this.zone.run(() => { this.state = null; this.version++; });
      });
    }
  }

  db(): Db {
    if (this.state) return this.state;
    let raw: string | null = null;
    try { raw = localStorage.getItem(DB_KEY); } catch {
      throw new ApiError(500, 'This browser blocks local storage (private mode or site settings). Allow storage for this site and reload.');
    }
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed.users) || !parsed.settings) throw new Error('missing users or settings');
        for (const k of COLLECTIONS) parsed[k] ??= [];
        this.state = parsed;
        if (migrate(parsed)) this.save();
        return this.state;
      } catch (err) {
        console.warn('Stored data could not be read, recreating demo data.', err);
      }
    }
    this.state = this.fresh();
    this.save();
    return this.state;
  }

  save() {
    try {
      localStorage.setItem(DB_KEY, JSON.stringify(this.state));
    } catch (err) {
      const full = err instanceof DOMException && (err.name === 'QuotaExceededError' || err.code === 22);
      throw new ApiError(507, full
        ? 'Browser storage is full. Export a backup from Detection rules, then reset the demo data.'
        : 'The browser refused to save the data.');
    }
  }

  /** Forget the in-memory copy; the next read loads from localStorage. */
  discard() {
    this.state = null;
  }

  /** Replace everything with fresh demo data. */
  reset() {
    this.state = this.fresh();
    this.save();
  }

  export(): string {
    return JSON.stringify(this.db(), null, 2);
  }

  import(json: string) {
    let parsed: Db;
    try { parsed = JSON.parse(json); } catch { throw new ApiError(400, 'That file is not valid JSON.'); }
    if (!Array.isArray(parsed?.users) || !parsed.users.length || !parsed.settings)
      throw new ApiError(400, 'That file is not a Sentinel backup: it has no users or settings.');
    for (const k of COLLECTIONS) parsed[k] ??= [];
    migrate(parsed);
    // A backup from the old server version has bcrypt hashes; give those users their demo password.
    for (const u of parsed.users) if (!u.passwordSalt) setPassword(u, demoPassword(u));
    const previous = this.state;
    this.state = parsed;
    try { this.save(); } catch (e) { this.state = previous; throw e; }
  }

  bytesUsed(): number {
    try { return (localStorage.getItem(DB_KEY) || '').length * 2; } catch { return 0; }
  }

  private fresh(): Db {
    const data: Db = buildSeed();
    for (const u of data.users) {
      setPassword(u, u.passwordPlain);
      delete u.passwordPlain;
    }
    data.meta.storage = 'browser';
    return data;
  }
}

/**
 * Upgrades data saved by an older version of the app, in place.
 * Returns true when something changed and the data should be saved.
 */
function migrate(d: Db): boolean {
  const from = d.meta?.schema ?? 1;
  if (from >= SCHEMA) return false;
  if (from < 2) migrateTo2(d);
  // Schema 3: the shop is Ayesha Motors.
  if (!d.meta?.company || d.meta.company === 'Lanka Auto Spares (Pvt) Ltd') d.meta = { ...d.meta, company: 'Ayesha Motors' };
  d.meta = { ...d.meta, schema: SCHEMA };
  return true;
}

function migrateTo2(d: Db) {
  // Schema 2: invoice approval options, bank reconciliation, Kandy and Galle branch managers.
  d.settings.approvals ??= { allSalesInvoices: false, supplierInvoices: false, sameBranchOnly: false };
  d.settings.bank ??= { dateWindowDays: 3, amountToleranceLkr: 0, bankChargeMaxLkr: 5000 };
  for (const m of BRANCH_MANAGERS) {
    if (d.users.some((u: { id: string; username: string }) => u.id === m.id || u.username === m.username)) continue;
    const u: Db = { ...m };
    setPassword(u, 'Manager@123');
    d.users.push(u);
  }
  const colombo = d.users.find((u: { id: string; title: string }) => u.id === 'U002' && u.title === 'Branch Manager');
  if (colombo) colombo.title = 'Branch Manager, Colombo';
  for (const si of d.supplierInvoices) {
    si.branchId ??= d.purchases.find((p: { id: string }) => p.id === si.purchaseId)?.branchId ?? null;
    si.approval ??= null;
  }
  for (const inv of d.invoices) inv.approvalReason ??= inv.evaluation?.needsApproval ? 'DISCOUNT' : null;
}

function demoPassword(u: { username: string; role: string }) {
  if (u.role === 'manager') return 'Manager@123';
  return ({ admin: 'Admin@123', manager: 'Manager@123', buyer: 'Buyer@123', buyer2: 'Buyer@123', store: 'Store@123', accounts: 'Accounts@123' } as Record<string, string>)[u.username]
    ?? (u.role === 'cashier' ? 'Cash@123' : 'Sales@123');
}

/* ---------------------------- passwords ---------------------------- */

export function setPassword(u: { passwordSalt?: string; passwordHash?: string }, password: string) {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  u.passwordSalt = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  u.passwordHash = hashPassword(password, u.passwordSalt);
}

export function checkPassword(u: { passwordSalt?: string; passwordHash?: string }, password: string) {
  return !!u.passwordSalt && hashPassword(password, u.passwordSalt) === u.passwordHash;
}

/** Salted, stretched SHA-256. Keeps plain passwords out of storage; it is not a
 *  security boundary, because anyone with the browser can edit the data. */
function hashPassword(password: string, salt: string) {
  let h = sha256(`${salt}:${password}`);
  for (let i = 0; i < 1000; i++) h = sha256(h + salt);
  return h;
}

/** Compact SHA-256 (works without crypto.subtle, i.e. on plain-HTTP network addresses). */
function sha256(message: string): string {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
    0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
    0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const bytes = new TextEncoder().encode(message);
  const len = bytes.length;
  const blocks = ((len + 9 + 63) >> 6) << 4; // number of 32-bit words
  const w = new Uint32Array(blocks);
  for (let i = 0; i < len; i++) w[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
  w[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
  w[blocks - 1] = len * 8;
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < blocks; i += 16) {
    for (let t = 0; t < 16; t++) W[t] = w[i + t];
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + W[t]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

export const _sha256ForTests = sha256;
