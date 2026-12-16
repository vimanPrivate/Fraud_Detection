import { Injectable, NgZone, inject, signal } from '@angular/core';
import { BRANCH_MANAGERS, buildSeed } from './seed';
import { ApiError } from './api-error';

/**
 * IndexedDB layout: database "sentinel", one object store "kv" with two records:
 *   "db"      - the whole application database (one object)
 *   "session" - who is signed in
 *   "prefs"   - display preferences (theme)
 */
const IDB_NAME = 'sentinel';
const IDB_VERSION = 1;
const STORE = 'kv';
/** Where the previous version kept the data in localStorage; moved to IndexedDB on first load. */
export const LEGACY_DB_KEY = 'sentinel.db.v1';
const LEGACY_SESSION_KEY = 'sentinel.session';
const LEGACY_THEME_KEY = 'ffds.theme';

const COLLECTIONS = [
  'users', 'branches', 'warehouses', 'suppliers', 'parts', 'purchases', 'receipts', 'supplierInvoices', 'payments',
  'quotations', 'stockCounts', 'stockReturns', 'invoices', 'refunds', 'cashUps', 'alerts', 'auditLog', 'bankStatements',
];
const SCHEMA = 3;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type StoredSession = { userId: string; user: any; expiresAt: number };

/**
 * Browser database backed by IndexedDB.
 *
 * IndexedDB is asynchronous, so the data is loaded once at start-up (`init`,
 * run by an app initializer before the first screen), kept in memory, and
 * written back in the background after every change. Writes are queued so they
 * land in order. Other tabs are told about changes over a BroadcastChannel and
 * reload from IndexedDB.
 */
@Injectable({ providedIn: 'root' })
export class LocalStore {
  private state: Db | null = null;
  private checkpointState: Db | null = null;
  private idb: IDBDatabase | null = null;
  private writes: Promise<void> = Promise.resolve();
  private channel: BroadcastChannel | null = null;
  private zone = inject(NgZone);

  /** Session loaded at start-up, for AuthService. */
  session: StoredSession | null = null;
  /** Display preferences loaded at start-up, for ThemeService. */
  prefs: { theme?: 'dark' | 'light' } = {};
  /** Set when a background save fails; the app shows it to the user. */
  readonly saveError = signal<string | null>(null);
  /** Incremented whenever another tab changes the data. */
  readonly version = signal(0);
  /** Problem that stops the app from using storage at all. */
  startupError: string | null = null;

  /** Opens IndexedDB and loads the data. Moves data over from localStorage the first time. */
  async init(): Promise<void> {
    try {
      this.idb = await openIdb();
    } catch {
      this.startupError = 'This browser does not allow the app to store data (private mode, or storage blocked in site settings). Allow storage for this site and reload.';
      return;
    }
    let data: Db = await this.get('db');
    let session: StoredSession | null = await this.get('session');
    this.prefs = (await this.get('prefs')) ?? {};
    if (!this.prefs.theme) {
      const t = legacyTheme();
      if (t) { this.prefs = { ...this.prefs, theme: t }; await this.put('prefs', this.prefs); }
    }

    if (!isValid(data)) {
      data = null;
      const legacy = readLegacy();
      if (legacy.db) {
        data = legacy.db;
        session ??= legacy.session;
      }
    }
    if (data) {
      for (const k of COLLECTIONS) data[k] ??= [];
      this.state = data;
      migrate(data);
    } else {
      this.state = this.fresh();
    }
    await this.put('db', this.state);
    this.session = session && session.expiresAt > Date.now() ? session : null;
    if (session && !this.session) await this.del('session');
    if (legacyPresent()) clearLegacy(); // only after the data is safely in IndexedDB

    // Ask the browser not to evict the data under storage pressure.
    navigator.storage?.persist?.().catch(() => {});

    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('sentinel');
      this.channel.onmessage = (e) => {
        if (e.data === 'db-changed') this.reloadFromIdb();
      };
    }
  }

  db(): Db {
    if (this.startupError) throw new ApiError(500, this.startupError);
    if (!this.state) throw new ApiError(500, 'The data is still loading. Try again in a moment.');
    return this.state;
  }

  /** Writes the current data to IndexedDB in the background. */
  save() {
    const snapshot = this.state;
    this.queue(async () => {
      await this.put('db', snapshot);
      this.channel?.postMessage('db-changed');
    });
  }

  /** Remember the data before a change, so a change that fails halfway can be undone. */
  checkpoint() {
    this.checkpointState = structuredClone(this.state);
  }

  /** Undo to the last checkpoint. */
  rollback() {
    if (this.checkpointState) this.state = this.checkpointState;
    this.checkpointState = null;
  }

  /** Resolves when every queued write has finished. */
  flush(): Promise<void> {
    return this.writes;
  }

  savePrefs(prefs: { theme?: 'dark' | 'light' }) {
    this.prefs = { ...this.prefs, ...prefs };
    const snapshot = this.prefs;
    this.queue(() => this.put('prefs', snapshot));
  }

  saveSession(session: StoredSession | null) {
    this.session = session;
    this.queue(() => (session ? this.put('session', session) : this.del('session')));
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
    this.state = parsed;
    this.save();
  }

  /** Approximate size of the stored data. */
  bytesUsed(): number {
    try { return new Blob([JSON.stringify(this.state)]).size; } catch { return 0; }
  }

  /* ----------------------------- internals ----------------------------- */

  private queue(job: () => Promise<void>) {
    this.writes = this.writes.then(job).catch((err) => {
      const full = err?.name === 'QuotaExceededError';
      const msg = full
        ? 'Browser storage is full, so the last change was not saved. Download a backup from Detection rules, then reset the demo data.'
        : 'The last change could not be saved in this browser. Reload the page; recent changes may be missing.';
      console.error('IndexedDB write failed', err);
      this.zone.run(() => this.saveError.set(msg));
    });
  }

  private async reloadFromIdb() {
    await this.writes;
    const data = await this.get('db');
    if (!isValid(data)) return;
    for (const k of COLLECTIONS) data[k] ??= [];
    this.zone.run(() => {
      this.state = data;
      this.version.update((v) => v + 1);
    });
  }

  private tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.idb) return reject(new Error('IndexedDB is not open'));
      const t = this.idb.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error ?? req.error);
      t.onabort = () => reject(t.error ?? new Error('IndexedDB transaction aborted'));
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private get(key: string): Promise<any> { return this.tx('readonly', (s) => s.get(key)); }
  private put(key: string, value: unknown): Promise<void> { return this.tx('readwrite', (s) => s.put(value, key)).then(() => undefined); }
  private del(key: string): Promise<void> { return this.tx('readwrite', (s) => s.delete(key)).then(() => undefined); }

  private fresh(): Db {
    const data: Db = buildSeed();
    for (const u of data.users) {
      setPassword(u, u.passwordPlain);
      delete u.passwordPlain;
    }
    data.meta.storage = 'indexeddb';
    return data;
  }
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no indexedDB'));
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab opened a newer version of the app: close so it can upgrade.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'));
  });
}

function isValid(d: Db) {
  return !!d && Array.isArray(d.users) && d.users.length > 0 && !!d.settings;
}

function legacyPresent() {
  try { return [LEGACY_DB_KEY, LEGACY_SESSION_KEY, LEGACY_THEME_KEY].some((k) => localStorage.getItem(k) !== null); } catch { return false; }
}

function legacyTheme(): 'dark' | 'light' | null {
  try { const t = localStorage.getItem(LEGACY_THEME_KEY); return t === 'dark' || t === 'light' ? t : null; } catch { return null; }
}

/** Data and session saved in localStorage by the previous version, if any. */
function readLegacy(): { db: Db | null; session: StoredSession | null } {
  try {
    const raw = localStorage.getItem(LEGACY_DB_KEY);
    const db = raw ? JSON.parse(raw) : null;
    const sraw = localStorage.getItem(LEGACY_SESSION_KEY);
    const session = sraw ? JSON.parse(sraw) : null;
    return { db: isValid(db) ? db : null, session: session?.userId ? session : null };
  } catch {
    return { db: null, session: null };
  }
}

function clearLegacy() {
  try {
    localStorage.removeItem(LEGACY_DB_KEY);
    localStorage.removeItem(LEGACY_SESSION_KEY);
    localStorage.removeItem(LEGACY_THEME_KEY);
  } catch { /* ignore */ }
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
