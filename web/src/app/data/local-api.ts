/* eslint-disable @typescript-eslint/no-explicit-any */
import { Injectable, inject } from '@angular/core';
import * as engineModule from './engine';
import * as rulesModule from './rules';
import * as extModule from './rules-ext';
import { ApiError } from './api-error';
import { LocalStore, checkPassword } from './local-store';
import { reconAlerts, reconcile, sampleStatementCsv } from './bank-recon';
import { Role, User } from '../core/models';

type Body = Record<string, any>;
type StoredUser = User & { passwordHash?: string; passwordSalt?: string; disabled?: boolean };

// The rule modules are untyped ports; this file is where their results get typed.
const engine: any = engineModule;
const rules: any = rulesModule;
const ext: any = extModule;

const now = () => new Date().toISOString();
const publicUser = ({ passwordHash, passwordSalt, ...u }: StoredUser): User => u as User;
const byDateDesc = (k: string) => (a: any, b: any) => String(b[k]).localeCompare(String(a[k])) || String(b.id).localeCompare(String(a.id));

function required(body: Body, fields: string[]) {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || body[f] === '');
  if (missing.length) throw new ApiError(400, `Missing: ${missing.join(', ')}`);
}
function allow(user: User, ...roles: Role[]) {
  if (!roles.includes(user.role)) throw new ApiError(403, 'Your role does not have access to this action.');
}
/** Deep copy so screens never hold references into the stored data. */
const out = <T>(v: T): T => structuredClone(v);

const AREAS: Record<string, string[]> = {
  PURCHASING: ['PROCUREMENT', 'THREE_WAY', 'DUPLICATE_PAYMENT', 'BANK_CHANGE', 'COLLUSION'],
  INVENTORY: ['INVENTORY'],
  SALES: ['DISCOUNT', 'REFUND', 'MARGIN'],
  CASH: ['CASH', 'BANK_RECON'],
};
const VERIFY_METHODS = ['Phone call to the registered number', 'Visit to the registered office', 'Letter to the registered address'];

/**
 * The application's back end, running in the browser. Every method mirrors one
 * of the former REST routes: same validation, role checks and independence rules.
 * Writes go through `commit`, which saves to localStorage.
 */
@Injectable({ providedIn: 'root' })
export class LocalApi {
  private store = inject(LocalStore);
  private get d() { return this.store.db(); }

  /** Run a change and save it. If the change throws partway or saving fails,
   *  drop the in-memory copy so it is reloaded from storage on the next call. */
  private commit<T>(fn: () => T): T {
    try {
      const result = fn();
      this.store.save();
      return result;
    } catch (err) {
      this.store.discard();
      throw err;
    }
  }

  /** Current user from the stored session id; throws 401 when it no longer exists. */
  userById(id: string | null): User {
    const u = id ? this.d.users.find((x: StoredUser) => x.id === id) : null;
    if (!u || u.disabled) throw new ApiError(401, 'Your session has ended. Sign in again.');
    return publicUser(u);
  }

  /* ------------------------------ auth ------------------------------ */
  login(username: string, password: string): User {
    const d = this.d;
    const user = d.users.find((u: StoredUser) => u.username === String(username || '').trim().toLowerCase());
    if (!user || !checkPassword(user, String(password || ''))) {
      this.commit(() => engine.audit(d, user?.id || null, 'LOGIN_FAILED', `Failed sign-in for "${username}"`));
      throw new ApiError(401, 'Username or password is incorrect.');
    }
    return this.commit(() => {
      user.lastLoginAt = now();
      engine.audit(d, user.id, 'LOGIN', 'Signed in');
      return out(publicUser(user));
    });
  }

  logout(user: User | null) {
    if (user) this.commit(() => engine.audit(this.d, user.id, 'LOGOUT', 'Signed out'));
  }

  /* --------------------------- master data --------------------------- */
  lookups(_u: User) {
    const d = this.d;
    return out({
      company: d.meta.company,
      parts: d.parts,
      suppliers: d.suppliers.map(({ bank, ...sup }: any) => ({ ...sup, bankVerified: bank?.verified ?? true })),
      branches: d.branches,
      warehouses: d.warehouses,
      users: d.users.map(publicUser),
      settings: d.settings,
    });
  }

  /* ----------------------- 1: supplier pricing ----------------------- */
  purchases(_u: User) { return out([...this.d.purchases].sort(byDateDesc('date'))); }

  previewPurchase(_u: User, b: Body) {
    return out(rules.evaluatePurchase(this.d, { ...b, qty: Number(b['qty']) || 0, unitPrice: Number(b['unitPrice']) || 0 }));
  }

  createPurchase(u: User, b: Body) {
    allow(u, 'admin', 'procurement', 'manager');
    required(b, ['date', 'partId', 'supplierId', 'qty', 'unitPrice']);
    if (Number(b['qty']) <= 0 || Number(b['unitPrice']) <= 0) throw new ApiError(400, 'Quantity and unit price must be above zero.');
    return this.commit(() => {
      const approvedBy = ['admin', 'manager'].includes(u.role) ? u.id : null;
      const r = engine.addPurchase(this.d, { ...b, branchId: u.branchId, buyerId: u.id, approvedBy }, now());
      engine.audit(this.d, u.id, 'PURCHASE_CREATED', `${r.record.id} · risk ${r.record.evaluation.risk}`);
      return out(r);
    });
  }

  supplierRisk(u: User) {
    allow(u, 'admin', 'manager');
    const d = this.d;
    return out(d.suppliers.map(({ bank, ...s }: any) => {
      const ps = d.purchases.filter((p: any) => p.supplierId === s.id);
      const flagged = ps.filter((p: any) => p.evaluation.risk !== 'ok');
      return {
        ...s,
        purchases: ps.length,
        spend: ps.reduce((a: number, p: any) => a + p.total, 0),
        flagged: flagged.length,
        overpayment: flagged.reduce((a: number, p: any) => a + p.evaluation.overpayment, 0),
        avgVariancePct: ps.length ? rules.round(ps.reduce((a: number, p: any) => a + p.evaluation.variancePct, 0) / ps.length, 1) : 0,
      };
    }));
  }

  /* --------------------------- 2: inventory --------------------------- */
  stockCounts(_u: User) { return out([...this.d.stockCounts].sort(byDateDesc('date'))); }

  createStockCount(u: User, b: Body) {
    allow(u, 'admin', 'storekeeper', 'manager');
    required(b, ['date', 'warehouseId', 'partId', 'opening', 'purchases', 'sales', 'actual']);
    if (['opening', 'purchases', 'sales', 'actual'].some((k) => Number(b[k]) < 0)) throw new ApiError(400, 'Quantities cannot be negative.');
    return this.commit(() => {
      const r = engine.addStockCount(this.d, { ...b, countedBy: u.id }, now());
      engine.audit(this.d, u.id, 'STOCK_COUNT_CREATED', `${r.record.id} · variance ${r.record.evaluation.variance}`);
      return out(r);
    });
  }

  stockReturns(_u: User) { return out([...this.d.stockReturns].reverse()); }

  createStockReturn(u: User, b: Body) {
    allow(u, 'admin', 'manager', 'storekeeper');
    required(b, ['date', 'invoiceNumber', 'partId', 'qty']);
    if (!(Number(b['qty']) > 0)) throw new ApiError(400, 'Quantity must be above zero.');
    return this.commit(() => {
      const r = engine.addStockReturn(this.d, { ...b, receivedBy: u.id }, now());
      engine.audit(this.d, u.id, 'CUSTOMER_RETURN_RECEIVED', `${r.record.id} · ${r.record.invoiceNumber}`);
      return out(r);
    });
  }

  /* --------------------------- 3: discounts --------------------------- */
  invoices(u: User) {
    let list = this.d.invoices;
    if (u.role === 'sales') list = list.filter((i: any) => i.salespersonId === u.id);
    return out([...list].sort(byDateDesc('date')));
  }

  createInvoice(u: User, b: Body) {
    allow(u, 'admin', 'manager', 'sales');
    required(b, ['date', 'customer', 'items']);
    if (!Array.isArray(b['items']) || !b['items'].length) throw new ApiError(400, 'Add at least one item.');
    if (b['items'].some((i: any) => !i.partId || Number(i.qty) <= 0 || Number(i.unitPrice) <= 0))
      throw new ApiError(400, 'Each item needs a part, a quantity and a price above zero.');
    const gross = b['items'].reduce((a: number, i: any) => a + Number(i.qty) * Number(i.unitPrice), 0);
    if (Number(b['discount']) < 0 || Number(b['discount']) > gross) throw new ApiError(400, 'Discount must be between zero and the invoice value.');
    return this.commit(() => {
      const salespersonId = u.role === 'sales' ? u.id : b['salespersonId'] || u.id;
      const branchId = this.d.users.find((x: any) => x.id === salespersonId)?.branchId ?? u.branchId;
      const r = engine.addInvoice(this.d, { ...b, salespersonId, branchId }, now());
      engine.audit(this.d, u.id, r.record.status === 'PENDING_APPROVAL' ? 'INVOICE_HELD' : 'INVOICE_COMPLETED',
        `${r.record.number} · ${r.record.evaluation.discountRate}% discount`);
      return out(r);
    });
  }

  decideInvoice(u: User, id: string, b: Body) {
    allow(u, 'admin', 'manager');
    const d = this.d;
    const inv = d.invoices.find((i: any) => i.id === id);
    if (!inv) throw new ApiError(404, 'Invoice not found.');
    if (inv.status !== 'PENDING_APPROVAL') throw new ApiError(409, 'This invoice is not waiting for approval.');
    if (inv.salespersonId === u.id) throw new ApiError(403, 'You cannot approve your own invoice.');
    this.checkBranch(u, inv.branchId);
    const decision = b['decision'] === 'APPROVED' ? 'APPROVED' : 'REJECTED';
    if (decision === 'REJECTED' && !b['note']) throw new ApiError(400, inv.approvalReason === 'DISCOUNT' ? 'Add a reason for rejecting the discount.' : 'Add a reason for rejecting the invoice.');
    return this.commit(() => {
      inv.status = decision;
      inv.approval = { by: u.id, at: now(), decision, note: b['note'] || '' };
      const alert = d.alerts.find((a: any) => a.key === `DISCOUNT:${inv.id}`);
      if (alert && alert.status === 'OPEN') {
        alert.status = decision === 'REJECTED' ? 'RESOLVED' : 'INVESTIGATING';
        alert.notes.push({ at: now(), by: u.id, text: `Discount ${decision.toLowerCase()} by ${u.name}. ${b['note'] || ''}`.trim() });
        alert.updatedAt = now();
      }
      engine.audit(d, u.id, inv.approvalReason === 'DISCOUNT' ? `DISCOUNT_${decision}` : `INVOICE_${decision}`, `${inv.number} · ${inv.evaluation.discountRate}%`);
      return out(inv);
    });
  }

  salesPatterns(u: User) { allow(u, 'admin', 'manager'); return out(rules.salesPatterns(this.d)); }

  /** With "same branch only" on, a manager may only decide on their own branch's records. Admins always can. */
  private checkBranch(u: User, branchId: string | null | undefined) {
    if (!this.d.settings.approvals?.sameBranchOnly || u.role === 'admin' || !branchId || branchId === u.branchId) return;
    const name = this.d.branches.find((x: any) => x.id === branchId)?.name ?? branchId;
    throw new ApiError(403, `Only the ${name} branch manager can approve this.`);
  }

  /* ------------------------ 4: three-way match ------------------------ */
  threeWay(u: User) {
    allow(u, 'admin', 'manager', 'accounts', 'storekeeper', 'procurement');
    const d = this.d;
    const status = (p: any) => {
      const received = d.receipts.filter((r: any) => r.purchaseId === p.id).reduce((a: number, r: any) => a + r.receivedQty, 0);
      const invs = d.supplierInvoices.filter((i: any) => i.purchaseId === p.id);
      const invoiced = invs.filter((i: any) => i.status !== 'REJECTED').reduce((a: number, i: any) => a + i.invoicedQty, 0);
      return { ...p, receivedQty: received, invoicedQty: invoiced, invoices: invs.map((i: any) => i.id), blocked: invs.some((i: any) => i.status === 'BLOCKED') };
    };
    return out({
      orders: d.purchases.filter((p: any) => p.date >= '2026-11-20' || d.receipts.some((r: any) => r.purchaseId === p.id)).map(status).sort(byDateDesc('date')),
      invoices: [...d.supplierInvoices].sort(byDateDesc('createdAt')),
      receipts: [...d.receipts].sort(byDateDesc('createdAt')),
    });
  }

  createReceipt(u: User, b: Body) {
    allow(u, 'admin', 'manager', 'storekeeper');
    required(b, ['purchaseId', 'date', 'receivedQty']);
    const po = this.d.purchases.find((p: any) => p.id === b['purchaseId']);
    if (!po) throw new ApiError(404, 'Purchase order not found.');
    if (!(Number(b['receivedQty']) > 0)) throw new ApiError(400, 'Received quantity must be above zero.');
    return this.commit(() => {
      const r = engine.addReceipt(this.d, { ...b, receivedBy: u.id }, now());
      engine.audit(this.d, u.id, 'GOODS_RECEIVED', `${r.record.id} · ${po.id} · ${r.record.receivedQty} units`);
      return out(r);
    });
  }

  previewSupplierInvoice(_u: User, b: Body) {
    const supplierId = b['supplierId'] || this.d.purchases.find((p: any) => p.id === b['purchaseId'])?.supplierId;
    return out(ext.evaluateSupplierInvoice(this.d, {
      id: '_', purchaseId: b['purchaseId'], supplierId, invoicedQty: Number(b['invoicedQty']) || 0, unitPrice: Number(b['unitPrice']) || 0,
    }));
  }

  createSupplierInvoice(u: User, b: Body) {
    allow(u, 'admin', 'manager', 'accounts');
    required(b, ['purchaseId', 'invoiceNo', 'invoiceDate', 'invoicedQty', 'unitPrice']);
    if (!(Number(b['invoicedQty']) > 0) || !(Number(b['unitPrice']) > 0)) throw new ApiError(400, 'Quantity and price must be above zero.');
    return this.commit(() => {
      const r = engine.addSupplierInvoice(this.d, { ...b, enteredBy: u.id }, now());
      engine.audit(this.d, u.id, r.record.status === 'BLOCKED' ? 'SUPPLIER_INVOICE_BLOCKED' : 'SUPPLIER_INVOICE_MATCHED',
        `${r.record.invoiceNo} · Rs. ${r.record.amount}`);
      return out(r);
    });
  }

  /**
   * Manager decision on a supplier invoice.
   *  - Waiting for approval (clean match): APPROVED or REJECTED.
   *  - Blocked by the three-way match: PARTIAL (pay only what was received at the
   *    order price), OVERRIDE (pay in full, reason and confirmation required) or REJECTED.
   */
  decideSupplierInvoice(u: User, id: string, b: Body) {
    allow(u, 'admin', 'manager');
    const d = this.d;
    const si = d.supplierInvoices.find((x: any) => x.id === id);
    if (!si) throw new ApiError(404, 'Supplier invoice not found.');
    if (!['PENDING_APPROVAL', 'BLOCKED'].includes(si.status)) throw new ApiError(409, 'This invoice is not waiting for a decision.');
    if (si.enteredBy === u.id) throw new ApiError(403, 'You entered this invoice, so someone else must decide.');
    this.checkBranch(u, si.branchId);
    const note = String(b['note'] || '').trim();
    const decision = String(b['decision']);
    let status: string;
    let approvedAmount = 0;
    if (decision === 'REJECTED') {
      if (!note) throw new ApiError(400, 'Add a reason for rejecting the invoice.');
      status = 'REJECTED';
    } else if (si.status === 'PENDING_APPROVAL' && decision === 'APPROVED') {
      status = 'APPROVED';
      approvedAmount = si.amount;
    } else if (si.status === 'BLOCKED' && decision === 'PARTIAL') {
      const ev = si.evaluation;
      const qty = Math.min(si.invoicedQty, ev.payableQty);
      if (!qty) throw new ApiError(409, 'Nothing on this invoice has been received yet, so there is nothing to approve.');
      status = 'PARTIALLY_APPROVED';
      approvedAmount = qty * Math.min(si.unitPrice, ev.poPrice);
    } else if (si.status === 'BLOCKED' && decision === 'OVERRIDE') {
      if (note.length < 10) throw new ApiError(400, 'Explain why you are paying an invoice that fails the three-way match (at least a sentence).');
      if (!b['confirmed']) throw new ApiError(400, 'Confirm that you accept the overpayment risk.');
      status = 'OVERRIDDEN';
      approvedAmount = si.amount;
    } else {
      throw new ApiError(400, 'That decision is not available for this invoice.');
    }
    return this.commit(() => {
      si.status = status;
      si.approval = { by: u.id, at: now(), decision: status, note, approvedAmount };
      d.alerts
        .filter((a: any) => a.key === `THREE-WAY:${si.id}` && ['OPEN', 'INVESTIGATING'].includes(a.status))
        .forEach((a: any) => {
          // Paying in full despite the mismatch keeps the alert under investigation.
          a.status = status === 'OVERRIDDEN' ? 'INVESTIGATING' : 'RESOLVED';
          a.updatedAt = now();
          a.notes.push({ at: now(), by: u.id, text: `${status.replace('_', ' ').toLowerCase()} by ${u.name}${approvedAmount ? `, Rs. ${approvedAmount.toLocaleString()} to pay` : ''}. ${note}`.trim() });
        });
      engine.audit(d, u.id, `SUPPLIER_INVOICE_${status}`, `${si.invoiceNo} · Rs. ${approvedAmount || si.amount}`);
      return out(si);
    });
  }

  /* ------------------- 11: bank reconciliation ------------------- */
  bankStatements(u: User) {
    allow(u, 'admin', 'manager');
    return out([...this.d.bankStatements].sort(byDateDesc('uploadedAt')));
  }

  importBankStatement(u: User, b: Body) {
    allow(u, 'admin');
    const lines = Array.isArray(b['lines']) ? b['lines'] : [];
    if (!lines.length) throw new ApiError(400, 'The file has no transactions to import. Check the column choices.');
    if (lines.some((l: any) => !/^\d{4}-\d{2}-\d{2}$/.test(l.date) || !(l.debit >= 0) || !(l.credit >= 0)))
      throw new ApiError(400, 'Some lines have an invalid date or amount.');
    const d = this.d;
    const id = engine.nextId(d.bankStatements, 'BS-');
    const result = reconcile(d, lines, id);
    const dup = d.bankStatements.find((s: any) => s.account === (b['account'] || '') && s.periodFrom === result.periodFrom && s.periodTo === result.periodTo && s.lines.length === result.lines.length);
    if (dup && !b['replace']) throw new ApiError(409, `This looks like ${dup.fileName}, uploaded ${dup.uploadedAt.slice(0, 10)}. Delete that one first to upload it again.`);
    return this.commit(() => {
      const st = { id, fileName: String(b['fileName'] || 'statement.csv'), account: String(b['account'] || '').trim(), uploadedBy: u.id, uploadedAt: now(), ...result };
      d.bankStatements.push(st);
      const alerts = engine.raiseAlerts(d, reconAlerts(d, st, u.id), now());
      engine.audit(d, u.id, 'BANK_STATEMENT_UPLOADED', `${st.fileName} · ${st.lines.length} lines · ${st.totals.exceptions} exceptions`);
      return out({ record: st, alerts });
    });
  }

  deleteBankStatement(u: User, id: string) {
    allow(u, 'admin');
    const d = this.d;
    const st = d.bankStatements.find((s: any) => s.id === id);
    if (!st) throw new ApiError(404, 'Statement not found.');
    return this.commit(() => {
      d.bankStatements = d.bankStatements.filter((s: any) => s.id !== id);
      d.alerts
        .filter((a: any) => a.refType === 'bankStatement' && a.refId === id && ['OPEN', 'INVESTIGATING'].includes(a.status))
        .forEach((a: any) => {
          a.status = 'DISMISSED';
          a.updatedAt = now();
          a.notes.push({ at: now(), by: u.id, text: `Statement ${st.fileName} deleted by ${u.name}.` });
        });
      engine.audit(d, u.id, 'BANK_STATEMENT_DELETED', st.fileName);
    });
  }

  sampleStatement(u: User) {
    allow(u, 'admin', 'manager');
    return sampleStatementCsv(this.d);
  }

  /* ------------------- 5 + 9: payments, bank changes ------------------- */
  private supplierView(sup: any, u: User) {
    const full = ['admin', 'accounts'].includes(u.role);
    const mask = (a: string) => (a ? '•••• ' + String(a).replace(/\s/g, '').slice(-4) : '');
    const b = sup.bank || {};
    return {
      ...sup,
      bank: {
        ...b,
        accountNo: full ? b.accountNo : mask(b.accountNo),
        previous: b.previous ? { ...b.previous, accountNo: full ? b.previous.accountNo : mask(b.previous.accountNo) } : null,
      },
    };
  }

  suppliers(u: User) {
    allow(u, 'admin', 'manager', 'accounts', 'procurement');
    return out(this.d.suppliers.map((s: any) => this.supplierView(s, u)));
  }

  changeBank(u: User, id: string, b: Body) {
    allow(u, 'admin', 'accounts', 'procurement');
    required(b, ['bankName', 'accountNo']);
    if (!this.d.suppliers.find((s: any) => s.id === id)) throw new ApiError(404, 'Supplier not found.');
    return this.commit(() => {
      const r = engine.changeBank(this.d, id, b, u.id, now());
      engine.audit(this.d, u.id, 'BANK_ACCOUNT_CHANGED', `${r.record.name} · request by ${b['requestChannel'] || 'email'}`);
      return out({ supplier: this.supplierView(r.record, u), alerts: r.alerts });
    });
  }

  verifyBank(u: User, id: string, b: Body) {
    allow(u, 'admin', 'manager');
    const sup = this.d.suppliers.find((s: any) => s.id === id);
    if (!sup) throw new ApiError(404, 'Supplier not found.');
    if (sup.bank?.verified) throw new ApiError(409, 'This bank account is already verified.');
    if (sup.bank?.changedBy === u.id) throw new ApiError(403, 'You made this change, so someone else must verify it.');
    if (!VERIFY_METHODS.includes(b['method']))
      throw new ApiError(400, 'Verify through a previously established contact: the registered phone number, office or address. Replying to the request email does not count.');
    if (!b['confirmed']) throw new ApiError(400, 'Confirm that the supplier confirmed the new account details.');
    return this.commit(() => {
      const r = engine.verifyBank(this.d, sup.id, b, u.id, now());
      engine.audit(this.d, u.id, 'BANK_ACCOUNT_VERIFIED', `${sup.name} · ${b['method']}`);
      return out({ supplier: this.supplierView(r.record, u), released: r.released });
    });
  }

  payments(u: User) {
    allow(u, 'admin', 'manager', 'accounts');
    return out([...this.d.payments].sort(byDateDesc('paymentDate')));
  }

  previewPayment(_u: User, b: Body) {
    return out(ext.evaluatePayment(this.d, {
      id: '_', supplierId: b['supplierId'], invoiceNo: b['invoiceNo'] || '', amount: Number(b['amount']) || 0,
      paymentDate: b['paymentDate'] || now().slice(0, 10),
    }));
  }

  createPayment(u: User, b: Body) {
    allow(u, 'admin', 'manager', 'accounts');
    required(b, ['supplierId', 'invoiceNo', 'invoiceDate', 'amount', 'paymentDate']);
    if (!(Number(b['amount']) > 0)) throw new ApiError(400, 'Amount must be above zero.');
    const { status, ...body } = b;
    return this.commit(() => {
      const r = engine.addPayment(this.d, { ...body, requestedBy: u.id }, now());
      engine.audit(this.d, u.id, r.record.status === 'HELD' ? 'PAYMENT_HELD' : 'PAYMENT_CLEARED',
        `${r.record.id} · ${r.record.invoiceNo} · Rs. ${r.record.amount}`);
      return out(r);
    });
  }

  decidePayment(u: User, id: string, b: Body) {
    allow(u, 'admin', 'manager');
    const d = this.d;
    const p = d.payments.find((x: any) => x.id === id);
    if (!p) throw new ApiError(404, 'Payment not found.');
    if (p.status !== 'HELD') throw new ApiError(409, 'This payment is not on hold.');
    if (p.requestedBy === u.id) throw new ApiError(403, 'You requested this payment, so someone else must decide.');
    const decision = b['decision'] === 'RELEASED' ? 'RELEASED' : 'REJECTED';
    if (decision === 'RELEASED' && p.evaluation.reasons.some((r: any) => r.code === 'BANK_CHANGE'))
      throw new ApiError(409, 'Verify the supplier bank account first. A payment held for a bank change cannot be released before that.');
    if (!b['note']) throw new ApiError(400, decision === 'RELEASED' ? 'Explain why this is not a duplicate.' : 'Add a reason.');
    return this.commit(() => {
      p.status = decision;
      p.decision = { by: u.id, at: now(), decision, note: b['note'] };
      d.alerts
        .filter((a: any) => a.refType === 'payment' && a.refId === p.id && ['OPEN', 'INVESTIGATING'].includes(a.status))
        .forEach((a: any) => {
          a.status = 'RESOLVED';
          a.updatedAt = now();
          a.notes.push({ at: now(), by: u.id, text: `Payment ${decision.toLowerCase()} by ${u.name}: ${b['note']}` });
        });
      engine.audit(d, u.id, `PAYMENT_${decision}`, `${p.id} · ${p.invoiceNo}`);
      return out(p);
    });
  }

  /* ----------------------- 6: cash reconciliation ----------------------- */
  cashUps(u: User) {
    allow(u, 'admin', 'manager', 'cashier');
    let list = this.d.cashUps;
    if (u.role === 'cashier') list = list.filter((c: any) => c.cashierId === u.id);
    return out([...list].sort((a: any, b: any) => b.date.localeCompare(a.date) || a.branchId.localeCompare(b.branchId)));
  }

  createCashUp(u: User, b: Body) {
    allow(u, 'admin', 'manager', 'cashier');
    required(b, ['date', 'recordedSales', 'deposited']);
    const nums = ['openingFloat', 'recordedSales', 'creditSales', 'cardPayments', 'qrPayments', 'cashExpenses', 'cashRefunds', 'cashHeldOnSite', 'deposited'];
    if (nums.some((k) => b[k] !== undefined && (Number(b[k]) < 0 || !Number.isFinite(Number(b[k])))))
      throw new ApiError(400, 'Amounts must be zero or more.');
    const d = this.d;
    const cashierId = u.role === 'cashier' ? u.id : b['cashierId'];
    const cashier = d.users.find((x: any) => x.id === cashierId && x.role === 'cashier');
    if (!cashier) throw new ApiError(400, 'Choose the cashier.');
    if (d.cashUps.some((c: any) => c.cashierId === cashierId && c.date === b['date']))
      throw new ApiError(409, `${cashier.name} already has a cash-up for ${b['date']}.`);
    return this.commit(() => {
      const r = engine.addCashUp(d, { ...b, cashierId, branchId: cashier.branchId }, now());
      engine.audit(d, u.id, 'CASH_UP', `${r.record.id} · variance Rs. ${r.record.evaluation.variance}`);
      return out(r);
    });
  }

  /* ----------------------------- 7: refunds ----------------------------- */
  refunds(u: User) {
    allow(u, 'admin', 'manager', 'sales', 'cashier');
    let list = this.d.refunds;
    if (['sales', 'cashier'].includes(u.role)) list = list.filter((r: any) => r.processedBy === u.id);
    return out([...list].sort(byDateDesc('date')));
  }

  previewRefund(u: User, b: Body) {
    return out(ext.evaluateRefund(this.d, {
      id: '_', invoiceNumber: b['invoiceNumber'] || '', customer: b['customer'] || '', partId: b['partId'],
      qty: Number(b['qty']) || 0, amount: Number(b['amount']) || 0, returnNoteNo: b['returnNoteNo'] || '', processedBy: u.id,
    }));
  }

  createRefund(u: User, b: Body) {
    allow(u, 'admin', 'manager', 'sales', 'cashier');
    required(b, ['date', 'invoiceNumber', 'customer', 'partId', 'qty', 'amount']);
    if (!(Number(b['qty']) > 0) || !(Number(b['amount']) > 0)) throw new ApiError(400, 'Quantity and amount must be above zero.');
    const { approval, ...body } = b;
    return this.commit(() => {
      const r = engine.addRefund(this.d, { ...body, processedBy: u.id }, now());
      engine.audit(this.d, u.id, 'REFUND_REQUESTED', `${r.record.id} · Rs. ${r.record.amount} · ${r.record.evaluation.failed.length} failed checks`);
      return out(r);
    });
  }

  decideRefund(u: User, id: string, b: Body) {
    allow(u, 'admin', 'manager');
    const d = this.d;
    const r = d.refunds.find((x: any) => x.id === id);
    if (!r) throw new ApiError(404, 'Refund not found.');
    if (r.status !== 'PENDING_APPROVAL') throw new ApiError(409, 'This refund is not waiting for approval.');
    if (r.processedBy === u.id) throw new ApiError(403, 'You processed this refund, so someone else must approve it.');
    const decision = b['decision'] === 'APPROVED' ? 'APPROVED' : 'REJECTED';
    if (decision === 'REJECTED' && !b['note']) throw new ApiError(400, 'Add a reason for rejecting the refund.');
    const serious = r.evaluation.failed.filter((k: string) => !['amountCorrect', 'independentApproval'].includes(k));
    if (decision === 'APPROVED' && serious.length && !b['override'])
      throw new ApiError(409, 'This refund fails key checks. Confirm you have reviewed them to approve anyway.');
    return this.commit(() => {
      r.status = decision;
      r.approval = { by: u.id, at: now(), decision, note: b['note'] || '' };
      r.evaluation = ext.evaluateRefund(d, r);
      d.alerts
        .filter((a: any) => a.key === `REFUND:${r.id}` && a.status === 'OPEN')
        .forEach((a: any) => {
          a.status = decision === 'REJECTED' ? 'RESOLVED' : 'INVESTIGATING';
          a.updatedAt = now();
          a.notes.push({ at: now(), by: u.id, text: `Refund ${decision.toLowerCase()} by ${u.name}. ${b['note'] || ''}`.trim() });
        });
      engine.audit(d, u.id, `REFUND_${decision}`, `${r.id} · Rs. ${r.amount}`);
      return out(r);
    });
  }

  refundPatterns(u: User) { allow(u, 'admin', 'manager'); return out(ext.refundPatterns(this.d)); }

  /* ----------------------------- 8: margins ----------------------------- */
  margins(u: User) {
    allow(u, 'admin', 'manager');
    const d = this.d;
    const lines: any[] = [];
    d.invoices.filter((i: any) => i.status !== 'REJECTED').forEach((inv: any) =>
      (inv.evaluation.lines || []).forEach((l: any) => {
        const item = inv.items.find((it: any) => it.partId === l.partId);
        lines.push({ ...l, invoiceId: inv.id, number: inv.number, date: inv.date, customer: inv.customer, salespersonId: inv.salespersonId,
          qty: item?.qty, unitPrice: item?.unitPrice, exception: inv.priceException });
      })
    );
    lines.sort((a, b) => a.marginPct - b.marginPct);
    return out({ lines, minimums: d.settings.margin });
  }

  /* ---------------------------- 10: collusion ---------------------------- */
  collusion(u: User) {
    allow(u, 'admin', 'manager');
    return out({ buyers: ext.collusionAnalysis(this.d), quotations: [...this.d.quotations].sort(byDateDesc('date')) });
  }

  createQuotation(u: User, b: Body) {
    allow(u, 'admin', 'manager', 'procurement');
    if (!b['partId'] || !b['date'] || !(Number(b['qty']) > 0)) throw new ApiError(400, 'Choose a part, a date and a quantity.');
    const quotes = (Array.isArray(b['quotes']) ? b['quotes'] : []).filter((q: any) => q.supplierId && Number(q.unitPrice) > 0);
    if (quotes.length < 2) throw new ApiError(400, 'Enter at least two supplier quotes.');
    const selected = quotes.find((q: any) => q.supplierId === b['selectedSupplierId']);
    if (!selected) throw new ApiError(400, 'Choose which quote was selected.');
    const cheapest = Math.min(...quotes.map((q: any) => Number(q.unitPrice)));
    if (Number(selected.unitPrice) > cheapest && !String(b['reason'] || '').trim())
      throw new ApiError(400, 'Explain why a more expensive quote was selected.');
    return this.commit(() => {
      const r = engine.addQuotation(this.d, { ...b, quotes, buyerId: u.role === 'procurement' ? u.id : b['buyerId'] || u.id }, now());
      engine.audit(this.d, u.id, 'QUOTATION_RECORDED', `${r.record.id}`);
      return out(r);
    });
  }

  /* ------------------------------ alerts ------------------------------ */
  alerts(u: User) {
    allow(u, 'admin', 'manager');
    return out([...this.d.alerts].sort(byDateDesc('createdAt')));
  }

  updateAlert(u: User, id: string, b: Body) {
    allow(u, 'admin', 'manager');
    const a = this.d.alerts.find((x: any) => x.id === id);
    if (!a) throw new ApiError(404, 'Alert not found.');
    const { status, note } = b;
    if (status && !['OPEN', 'INVESTIGATING', 'RESOLVED', 'DISMISSED'].includes(status)) throw new ApiError(400, 'Unknown status.');
    return this.commit(() => {
      if (status) a.status = status;
      if (note) a.notes.push({ at: now(), by: u.id, text: note });
      a.updatedAt = now();
      engine.audit(this.d, u.id, 'ALERT_UPDATED', `${a.id} → ${a.status}`);
      return out(a);
    });
  }

  /* ----------------------------- dashboard ----------------------------- */
  dashboard(u: User) {
    allow(u, 'admin', 'manager');
    const d = this.d;
    const active = d.alerts.filter((a: any) => ['OPEN', 'INVESTIGATING'].includes(a.status));
    const weight: Record<string, number> = { high: 26, medium: 12, low: 4 };
    const summarise = (list: any[]) => ({
      openAlerts: list.length,
      highAlerts: list.filter((a) => a.severity === 'high').length,
      exposure: list.reduce((s, a) => s + (a.amountAtRisk || 0), 0),
      riskIndex: Math.min(100, list.reduce((s, a) => s + weight[a.severity], 0)),
    });
    const scenarios = Object.fromEntries(Object.values(AREAS).flat().map((k) => [k, summarise(active.filter((a: any) => a.scenario === k))]));
    const areas = Object.fromEntries(Object.entries(AREAS).map(([k, list]) => [k, summarise(active.filter((a: any) => list.includes(a.scenario)))]));

    // Ten weeks ending today, or at the end of the demo data if that is later.
    const demoEnd = new Date('2026-12-07T23:59:59Z');
    const end = demoEnd < new Date() ? new Date() : demoEnd;
    const trend = [];
    for (let i = 9; i >= 0; i--) {
      const to = new Date(end.getTime() - i * 7 * 864e5);
      const from = new Date(to.getTime() - 7 * 864e5);
      const inWeek = d.alerts.filter((a: any) => new Date(a.createdAt) > from && new Date(a.createdAt) <= to);
      const row: Record<string, any> = { weekEnding: to.toISOString().slice(0, 10) };
      for (const [k, list] of Object.entries(AREAS)) row[k] = inWeek.filter((a: any) => list.includes(a.scenario)).reduce((s: number, a: any) => s + a.amountAtRisk, 0);
      trend.push(row);
    }

    return out({
      totals: {
        exposure: active.reduce((s: number, a: any) => s + (a.amountAtRisk || 0), 0),
        openAlerts: active.length,
        highAlerts: active.filter((a: any) => a.severity === 'high').length,
        pendingApprovals:
          d.invoices.filter((i: any) => i.status === 'PENDING_APPROVAL').length +
          d.refunds.filter((r: any) => r.status === 'PENDING_APPROVAL').length +
          d.payments.filter((p: any) => p.status === 'HELD').length +
          d.supplierInvoices.filter((x: any) => ['PENDING_APPROVAL', 'BLOCKED'].includes(x.status)).length,
        recordsChecked: d.purchases.length + d.stockCounts.length + d.invoices.length + d.supplierInvoices.length + d.payments.length + d.cashUps.length + d.refunds.length,
      },
      areas,
      scenarios,
      trend,
      recentAlerts: [...active].sort(byDateDesc('createdAt')).slice(0, 7),
      peopleAtRisk: d.users
        .map((x: any) => {
          const mine = active.filter((a: any) => a.subjectUserId === x.id);
          return { id: x.id, name: x.name, title: x.title, alerts: mine.length, exposure: mine.reduce((s: number, a: any) => s + a.amountAtRisk, 0), scenarios: [...new Set(mine.map((a: any) => a.scenario))] };
        })
        .filter((x: any) => x.alerts)
        .sort((a: any, b: any) => b.exposure - a.exposure),
    });
  }

  /* ------------------------------ settings ------------------------------ */
  settings(_u: User) { return out(this.d.settings); }

  saveSettings(u: User, s: Body) {
    allow(u, 'admin');
    const current = this.d.settings;
    const next = structuredClone(current);
    for (const group of Object.keys(current)) {
      for (const key of Object.keys(current[group])) {
        const v = s?.[group]?.[key];
        if (v === undefined) continue;
        if (typeof current[group][key] === 'boolean') { next[group][key] = v === true || v === 'true'; continue; }
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) throw new ApiError(400, `${group}.${key} must be a positive number.`);
        next[group][key] = n;
      }
    }
    return this.commit(() => {
      this.d.settings = next;
      engine.audit(this.d, u.id, 'SETTINGS_UPDATED', 'Detection thresholds changed');
      return out(next);
    });
  }

  audit(u: User) {
    allow(u, 'admin', 'manager');
    return out([...this.d.auditLog].reverse().slice(0, 200));
  }

  /* ------------------------- data management ------------------------- */
  storageInfo(u: User) {
    allow(u, 'admin', 'manager');
    return { bytes: this.store.bytesUsed(), seededAt: this.d.meta.seededAt as string };
  }

  exportData(u: User) {
    allow(u, 'admin');
    this.commit(() => engine.audit(this.d, u.id, 'DATA_EXPORTED', 'Backup downloaded'));
    return this.store.export();
  }

  importData(u: User, json: string) {
    allow(u, 'admin');
    this.store.import(json);
    // The admin who imported may not exist in the backup; log against whoever is there.
    const actor = this.d.users.find((x: any) => x.id === u.id)?.id ?? null;
    this.commit(() => engine.audit(this.d, actor, 'DATA_IMPORTED', 'Backup restored'));
  }

  resetData(u: User) {
    allow(u, 'admin');
    this.store.reset();
  }
}
