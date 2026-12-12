// Financial Fraud Detection System - REST API over a JSON file database.
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { db, save, DB_FILE } = require('./db');
const engine = require('./engine');
const rules = require('./rules');
const ext = require('./rules-ext');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'ffds-dev-secret-change-me';

const app = express();
app.use(cors());
app.use(express.json());

/* ----------------------------- helpers ----------------------------- */
const publicUser = ({ passwordHash, ...u }) => u;
const now = () => new Date().toISOString();
const bad = (res, status, message) => res.status(status).json({ message });

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db().users.find((u) => u.id === payload.sub);
    if (!user || user.disabled) return bad(res, 401, 'Your session has ended. Sign in again.');
    req.user = user;
    next();
  } catch {
    bad(res, 401, 'Your session has ended. Sign in again.');
  }
}

const allow = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : bad(res, 403, 'Your role does not have access to this action.');

function required(body, fields) {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || body[f] === '');
  return missing.length ? `Missing: ${missing.join(', ')}` : null;
}

/* ------------------------------ auth ------------------------------- */
app.post('/api/auth/login', (req, res, next) => {
  try {
  const { username, password } = req.body || {};
  const data = db();
  const user = data.users.find((u) => u.username === String(username || '').trim().toLowerCase());
  if (!user || !bcrypt.compareSync(String(password || ''), user.passwordHash)) {
    engine.audit(data, user?.id || null, 'LOGIN_FAILED', `Failed sign-in for "${username}"`);
    save();
    return bad(res, 401, 'Username or password is incorrect.');
  }
  user.lastLoginAt = now();
  engine.audit(data, user.id, 'LOGIN', 'Signed in');
  save();
  const token = jwt.sign({ sub: user.id, role: user.role }, JWT_SECRET, { expiresIn: '8h' });
  res.json({ token, user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

app.get('/api/auth/me', auth, (req, res) => res.json(publicUser(req.user)));

/* --------------------------- master data --------------------------- */
app.get('/api/lookups', auth, (req, res) => {
  const d = db();
  res.json({
    company: d.meta.company,
    parts: d.parts,
    suppliers: d.suppliers.map(({ bank, ...sup }) => ({ ...sup, bankVerified: bank?.verified ?? true })),
    branches: d.branches,
    warehouses: d.warehouses,
    users: d.users.map(publicUser),
    settings: d.settings,
  });
});

/* ----------------------- Scenario 1: purchases ---------------------- */
app.get('/api/purchases', auth, (req, res) => {
  res.json([...db().purchases].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)));
});

app.post('/api/purchases/preview', auth, (req, res) => {
  const p = { ...req.body, qty: Number(req.body.qty) || 0, unitPrice: Number(req.body.unitPrice) || 0 };
  res.json(rules.evaluatePurchase(db(), p));
});

app.post('/api/purchases', auth, allow('admin', 'procurement', 'manager'), (req, res) => {
  const err = required(req.body, ['date', 'partId', 'supplierId', 'qty', 'unitPrice']);
  if (err) return bad(res, 400, err);
  if (Number(req.body.qty) <= 0 || Number(req.body.unitPrice) <= 0) return bad(res, 400, 'Quantity and unit price must be above zero.');
  const data = db();
  const approvedBy = ['admin', 'manager'].includes(req.user.role) ? req.user.id : null;
  const result = engine.addPurchase(data, { ...req.body, branchId: req.user.branchId, buyerId: req.user.id, approvedBy }, now());
  engine.audit(data, req.user.id, 'PURCHASE_CREATED', `${result.record.id} · risk ${result.record.evaluation.risk}`);
  save();
  res.status(201).json(result);
});

app.get('/api/suppliers/risk', auth, allow('admin', 'manager'), (req, res) => {
  const d = db();
  res.json(
    d.suppliers.map((s) => {
      const ps = d.purchases.filter((p) => p.supplierId === s.id);
      const flagged = ps.filter((p) => p.evaluation.risk !== 'ok');
      return {
        ...s,
        purchases: ps.length,
        spend: ps.reduce((a, p) => a + p.total, 0),
        flagged: flagged.length,
        overpayment: flagged.reduce((a, p) => a + p.evaluation.overpayment, 0),
        avgVariancePct: ps.length ? rules.round(ps.reduce((a, p) => a + p.evaluation.variancePct, 0) / ps.length, 1) : 0,
      };
    })
  );
});

/* ---------------------- Scenario 2: stock counts -------------------- */
app.get('/api/stock-counts', auth, (req, res) => {
  res.json([...db().stockCounts].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)));
});

app.post('/api/stock-counts', auth, allow('admin', 'storekeeper', 'manager'), (req, res) => {
  const err = required(req.body, ['date', 'warehouseId', 'partId', 'opening', 'purchases', 'sales', 'actual']);
  if (err) return bad(res, 400, err);
  if (['opening', 'purchases', 'sales', 'actual'].some((k) => Number(req.body[k]) < 0)) return bad(res, 400, 'Quantities cannot be negative.');
  const data = db();
  const result = engine.addStockCount(data, { ...req.body, countedBy: req.user.id }, now());
  engine.audit(data, req.user.id, 'STOCK_COUNT_CREATED', `${result.record.id} · variance ${result.record.evaluation.variance}`);
  save();
  res.status(201).json(result);
});

/* ------------------------ Scenario 3: invoices ---------------------- */
app.get('/api/invoices', auth, (req, res) => {
  let list = db().invoices;
  if (req.user.role === 'sales') list = list.filter((i) => i.salespersonId === req.user.id);
  res.json([...list].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)));
});

app.post('/api/invoices', auth, allow('admin', 'manager', 'sales'), (req, res) => {
  const err = required(req.body, ['date', 'customer', 'items']);
  if (err) return bad(res, 400, err);
  if (!Array.isArray(req.body.items) || !req.body.items.length) return bad(res, 400, 'Add at least one item.');
  if (req.body.items.some((i) => !i.partId || Number(i.qty) <= 0 || Number(i.unitPrice) <= 0))
    return bad(res, 400, 'Each item needs a part, a quantity and a price above zero.');
  const gross = req.body.items.reduce((a, i) => a + Number(i.qty) * Number(i.unitPrice), 0);
  if (Number(req.body.discount) < 0 || Number(req.body.discount) > gross) return bad(res, 400, 'Discount must be between zero and the invoice value.');
  const data = db();
  const result = engine.addInvoice(
    data,
    { ...req.body, salespersonId: req.user.role === 'sales' ? req.user.id : req.body.salespersonId || req.user.id, branchId: req.user.branchId },
    now()
  );
  engine.audit(
    data,
    req.user.id,
    result.record.status === 'PENDING_APPROVAL' ? 'INVOICE_HELD' : 'INVOICE_COMPLETED',
    `${result.record.number} · ${result.record.evaluation.discountRate}% discount`
  );
  save();
  res.status(201).json(result);
});

app.post('/api/invoices/:id/decision', auth, allow('admin', 'manager'), (req, res) => {
  const data = db();
  const inv = data.invoices.find((i) => i.id === req.params.id);
  if (!inv) return bad(res, 404, 'Invoice not found.');
  if (inv.status !== 'PENDING_APPROVAL') return bad(res, 409, 'This invoice is not waiting for approval.');
  // Independence: the person who raised the discount cannot approve it.
  if (inv.salespersonId === req.user.id) return bad(res, 403, 'You cannot approve a discount on your own invoice.');
  const decision = req.body.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
  if (decision === 'REJECTED' && !req.body.note) return bad(res, 400, 'Add a reason for rejecting the discount.');
  inv.status = decision;
  inv.approval = { by: req.user.id, at: now(), decision, note: req.body.note || '' };
  const alert = data.alerts.find((a) => a.key === `DISCOUNT:${inv.id}`);
  if (alert && alert.status === 'OPEN') {
    alert.status = decision === 'REJECTED' ? 'RESOLVED' : 'INVESTIGATING';
    alert.notes.push({ at: now(), by: req.user.id, text: `Discount ${decision.toLowerCase()} by ${req.user.name}. ${req.body.note || ''}`.trim() });
    alert.updatedAt = now();
  }
  engine.audit(data, req.user.id, `DISCOUNT_${decision}`, `${inv.number} · ${inv.evaluation.discountRate}%`);
  save();
  res.json(inv);
});

app.get('/api/sales/patterns', auth, allow('admin', 'manager'), (req, res) => res.json(rules.salesPatterns(db())));


/* ------------------ Scenario 4: three-way matching ------------------ */
function poStatus(d, p) {
  const received = d.receipts.filter((r) => r.purchaseId === p.id).reduce((a, r) => a + r.receivedQty, 0);
  const invs = d.supplierInvoices.filter((i) => i.purchaseId === p.id);
  const invoiced = invs.filter((i) => i.status !== 'REJECTED').reduce((a, i) => a + i.invoicedQty, 0);
  return { ...p, receivedQty: received, invoicedQty: invoiced, invoices: invs.map((i) => i.id), blocked: invs.some((i) => i.status === 'BLOCKED') };
}

app.get('/api/three-way', auth, allow('admin', 'manager', 'accounts', 'storekeeper', 'procurement'), (req, res) => {
  const d = db();
  res.json({
    orders: d.purchases.filter((p) => p.date >= '2026-11-20' || d.receipts.some((r) => r.purchaseId === p.id)).map((p) => poStatus(d, p))
      .sort((a, b) => b.date.localeCompare(a.date)),
    invoices: [...d.supplierInvoices].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    receipts: [...d.receipts].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  });
});

app.post('/api/receipts', auth, allow('admin', 'manager', 'storekeeper'), (req, res) => {
  const err = required(req.body, ['purchaseId', 'date', 'receivedQty']);
  if (err) return bad(res, 400, err);
  const d = db();
  const po = d.purchases.find((p) => p.id === req.body.purchaseId);
  if (!po) return bad(res, 404, 'Purchase order not found.');
  if (!(Number(req.body.receivedQty) > 0)) return bad(res, 400, 'Received quantity must be above zero.');
  const result = engine.addReceipt(d, { ...req.body, receivedBy: req.user.id }, now());
  engine.audit(d, req.user.id, 'GOODS_RECEIVED', `${result.record.id} · ${po.id} · ${result.record.receivedQty} units`);
  save();
  res.status(201).json(result);
});

app.post('/api/supplier-invoices/preview', auth, (req, res) => {
  const b = req.body;
  res.json(ext.evaluateSupplierInvoice(db(), { id: '_', purchaseId: b.purchaseId, supplierId: b.supplierId || db().purchases.find((p) => p.id === b.purchaseId)?.supplierId, invoicedQty: Number(b.invoicedQty) || 0, unitPrice: Number(b.unitPrice) || 0 }));
});

app.post('/api/supplier-invoices', auth, allow('admin', 'manager', 'accounts'), (req, res) => {
  const err = required(req.body, ['purchaseId', 'invoiceNo', 'invoiceDate', 'invoicedQty', 'unitPrice']);
  if (err) return bad(res, 400, err);
  if (!(Number(req.body.invoicedQty) > 0) || !(Number(req.body.unitPrice) > 0)) return bad(res, 400, 'Quantity and price must be above zero.');
  const d = db();
  const result = engine.addSupplierInvoice(d, { ...req.body, enteredBy: req.user.id }, now());
  engine.audit(d, req.user.id, result.record.status === 'BLOCKED' ? 'SUPPLIER_INVOICE_BLOCKED' : 'SUPPLIER_INVOICE_MATCHED', `${result.record.invoiceNo} · Rs. ${result.record.amount}`);
  save();
  res.status(201).json(result);
});

/* ------------- Scenarios 5 + 9: supplier payments, bank changes ------------- */
const maskAcc = (a) => (a ? '•••• ' + String(a).replace(/\s/g, '').slice(-4) : '');
function supplierView(sup, user) {
  const full = ['admin', 'accounts'].includes(user.role);
  const b = sup.bank || {};
  return {
    ...sup,
    bank: {
      ...b,
      accountNo: full ? b.accountNo : maskAcc(b.accountNo),
      previous: b.previous ? { ...b.previous, accountNo: full ? b.previous.accountNo : maskAcc(b.previous.accountNo) } : null,
    },
  };
}

app.get('/api/suppliers', auth, allow('admin', 'manager', 'accounts', 'procurement'), (req, res) => {
  res.json(db().suppliers.map((s) => supplierView(s, req.user)));
});

app.put('/api/suppliers/:id/bank', auth, allow('admin', 'accounts', 'procurement'), (req, res) => {
  const err = required(req.body, ['bankName', 'accountNo']);
  if (err) return bad(res, 400, err);
  const d = db();
  if (!d.suppliers.find((s) => s.id === req.params.id)) return bad(res, 404, 'Supplier not found.');
  const result = engine.changeBank(d, req.params.id, req.body, req.user.id, now());
  engine.audit(d, req.user.id, 'BANK_ACCOUNT_CHANGED', `${result.record.name} · request by ${req.body.requestChannel || 'email'}`);
  save();
  res.json({ supplier: supplierView(result.record, req.user), alerts: result.alerts });
});

const VERIFY_METHODS = ['Phone call to the registered number', 'Visit to the registered office', 'Letter to the registered address'];
app.post('/api/suppliers/:id/bank/verify', auth, allow('admin', 'manager'), (req, res) => {
  const d = db();
  const sup = d.suppliers.find((s) => s.id === req.params.id);
  if (!sup) return bad(res, 404, 'Supplier not found.');
  if (sup.bank?.verified) return bad(res, 409, 'This bank account is already verified.');
  if (sup.bank?.changedBy === req.user.id) return bad(res, 403, 'You made this change, so someone else must verify it.');
  if (!VERIFY_METHODS.includes(req.body.method))
    return bad(res, 400, 'Verify through a previously established contact: the registered phone number, office or address. Replying to the request email does not count.');
  if (!req.body.confirmed) return bad(res, 400, 'Confirm that the supplier confirmed the new account details.');
  const result = engine.verifyBank(d, sup.id, req.body, req.user.id, now());
  engine.audit(d, req.user.id, 'BANK_ACCOUNT_VERIFIED', `${sup.name} · ${req.body.method}`);
  save();
  res.json({ supplier: supplierView(result.record, req.user), released: result.released });
});

app.get('/api/payments', auth, allow('admin', 'manager', 'accounts'), (req, res) => {
  res.json([...db().payments].sort((a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.id.localeCompare(a.id)));
});

app.post('/api/payments/preview', auth, (req, res) => {
  const b = req.body;
  res.json(ext.evaluatePayment(db(), { id: '_', supplierId: b.supplierId, invoiceNo: b.invoiceNo || '', amount: Number(b.amount) || 0, paymentDate: b.paymentDate || now().slice(0, 10) }));
});

app.post('/api/payments', auth, allow('admin', 'manager', 'accounts'), (req, res) => {
  const err = required(req.body, ['supplierId', 'invoiceNo', 'invoiceDate', 'amount', 'paymentDate']);
  if (err) return bad(res, 400, err);
  if (!(Number(req.body.amount) > 0)) return bad(res, 400, 'Amount must be above zero.');
  const d = db();
  const { status, ...body } = req.body;
  const result = engine.addPayment(d, { ...body, requestedBy: req.user.id }, now());
  engine.audit(d, req.user.id, result.record.status === 'HELD' ? 'PAYMENT_HELD' : 'PAYMENT_CLEARED', `${result.record.id} · ${result.record.invoiceNo} · Rs. ${result.record.amount}`);
  save();
  res.status(201).json(result);
});

app.post('/api/payments/:id/decision', auth, allow('admin', 'manager'), (req, res) => {
  const d = db();
  const p = d.payments.find((x) => x.id === req.params.id);
  if (!p) return bad(res, 404, 'Payment not found.');
  if (p.status !== 'HELD') return bad(res, 409, 'This payment is not on hold.');
  if (p.requestedBy === req.user.id) return bad(res, 403, 'You requested this payment, so someone else must decide.');
  const decision = req.body.decision === 'RELEASED' ? 'RELEASED' : 'REJECTED';
  if (decision === 'RELEASED' && p.evaluation.reasons.some((r) => r.code === 'BANK_CHANGE'))
    return bad(res, 409, 'Verify the supplier bank account first. A payment held for a bank change cannot be released before that.');
  if (!req.body.note) return bad(res, 400, decision === 'RELEASED' ? 'Explain why this is not a duplicate.' : 'Add a reason.');
  p.status = decision;
  p.decision = { by: req.user.id, at: now(), decision, note: req.body.note };
  d.alerts
    .filter((a) => a.refType === 'payment' && a.refId === p.id && ['OPEN', 'INVESTIGATING'].includes(a.status))
    .forEach((a) => {
      a.status = 'RESOLVED';
      a.updatedAt = now();
      a.notes.push({ at: now(), by: req.user.id, text: `Payment ${decision.toLowerCase()} by ${req.user.name}: ${req.body.note}` });
    });
  engine.audit(d, req.user.id, `PAYMENT_${decision}`, `${p.id} · ${p.invoiceNo}`);
  save();
  res.json(p);
});

/* ------------------- Scenario 6: cash reconciliation ------------------- */
app.get('/api/cash-ups', auth, allow('admin', 'manager', 'cashier'), (req, res) => {
  let list = db().cashUps;
  if (req.user.role === 'cashier') list = list.filter((c) => c.cashierId === req.user.id);
  res.json([...list].sort((a, b) => b.date.localeCompare(a.date) || a.branchId.localeCompare(b.branchId)));
});

app.post('/api/cash-ups', auth, allow('admin', 'manager', 'cashier'), (req, res) => {
  const err = required(req.body, ['date', 'recordedSales', 'deposited']);
  if (err) return bad(res, 400, err);
  const nums = ['openingFloat', 'recordedSales', 'creditSales', 'cardPayments', 'qrPayments', 'cashExpenses', 'cashRefunds', 'cashHeldOnSite', 'deposited'];
  if (nums.some((k) => req.body[k] !== undefined && (Number(req.body[k]) < 0 || !Number.isFinite(Number(req.body[k])))))
    return bad(res, 400, 'Amounts must be zero or more.');
  const d = db();
  const cashierId = req.user.role === 'cashier' ? req.user.id : req.body.cashierId;
  const cashier = d.users.find((u) => u.id === cashierId && u.role === 'cashier');
  if (!cashier) return bad(res, 400, 'Choose the cashier.');
  if (d.cashUps.some((c) => c.cashierId === cashierId && c.date === req.body.date))
    return bad(res, 409, `${cashier.name} already has a cash-up for ${req.body.date}.`);
  const result = engine.addCashUp(d, { ...req.body, cashierId, branchId: cashier.branchId }, now());
  engine.audit(d, req.user.id, 'CASH_UP', `${result.record.id} · variance Rs. ${result.record.evaluation.variance}`);
  save();
  res.status(201).json(result);
});

/* ----------------- Scenario 7: returns + refunds ----------------- */
app.get('/api/stock-returns', auth, (req, res) => res.json([...db().stockReturns].reverse()));

app.post('/api/stock-returns', auth, allow('admin', 'manager', 'storekeeper'), (req, res) => {
  const err = required(req.body, ['date', 'invoiceNumber', 'partId', 'qty']);
  if (err) return bad(res, 400, err);
  if (!(Number(req.body.qty) > 0)) return bad(res, 400, 'Quantity must be above zero.');
  const d = db();
  const result = engine.addStockReturn(d, { ...req.body, receivedBy: req.user.id }, now());
  engine.audit(d, req.user.id, 'CUSTOMER_RETURN_RECEIVED', `${result.record.id} · ${result.record.invoiceNumber}`);
  save();
  res.status(201).json(result);
});

app.get('/api/refunds', auth, allow('admin', 'manager', 'sales', 'cashier'), (req, res) => {
  let list = db().refunds;
  if (['sales', 'cashier'].includes(req.user.role)) list = list.filter((r) => r.processedBy === req.user.id);
  res.json([...list].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)));
});

app.post('/api/refunds/preview', auth, (req, res) => {
  const b = req.body;
  res.json(ext.evaluateRefund(db(), { id: '_', invoiceNumber: b.invoiceNumber || '', customer: b.customer || '', partId: b.partId, qty: Number(b.qty) || 0, amount: Number(b.amount) || 0, returnNoteNo: b.returnNoteNo || '', processedBy: req.user.id }));
});

app.post('/api/refunds', auth, allow('admin', 'manager', 'sales', 'cashier'), (req, res) => {
  const err = required(req.body, ['date', 'invoiceNumber', 'customer', 'partId', 'qty', 'amount']);
  if (err) return bad(res, 400, err);
  if (!(Number(req.body.qty) > 0) || !(Number(req.body.amount) > 0)) return bad(res, 400, 'Quantity and amount must be above zero.');
  const d = db();
  const { approval, ...body } = req.body;
  const result = engine.addRefund(d, { ...body, processedBy: req.user.id }, now());
  engine.audit(d, req.user.id, 'REFUND_REQUESTED', `${result.record.id} · Rs. ${result.record.amount} · ${result.record.evaluation.failed.length} failed checks`);
  save();
  res.status(201).json(result);
});

app.post('/api/refunds/:id/decision', auth, allow('admin', 'manager'), (req, res) => {
  const d = db();
  const r = d.refunds.find((x) => x.id === req.params.id);
  if (!r) return bad(res, 404, 'Refund not found.');
  if (r.status !== 'PENDING_APPROVAL') return bad(res, 409, 'This refund is not waiting for approval.');
  if (r.processedBy === req.user.id) return bad(res, 403, 'You processed this refund, so someone else must approve it.');
  const decision = req.body.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
  if (decision === 'REJECTED' && !req.body.note) return bad(res, 400, 'Add a reason for rejecting the refund.');
  const serious = r.evaluation.failed.filter((k) => !['amountCorrect', 'independentApproval'].includes(k));
  if (decision === 'APPROVED' && serious.length && !req.body.override)
    return bad(res, 409, 'This refund fails key checks. Confirm you have reviewed them to approve anyway.');
  r.status = decision;
  r.approval = { by: req.user.id, at: now(), decision, note: req.body.note || '' };
  r.evaluation = ext.evaluateRefund(d, r);
  d.alerts
    .filter((a) => a.key === `REFUND:${r.id}` && a.status === 'OPEN')
    .forEach((a) => {
      a.status = decision === 'REJECTED' ? 'RESOLVED' : 'INVESTIGATING';
      a.updatedAt = now();
      a.notes.push({ at: now(), by: req.user.id, text: `Refund ${decision.toLowerCase()} by ${req.user.name}. ${req.body.note || ''}`.trim() });
    });
  engine.audit(d, req.user.id, `REFUND_${decision}`, `${r.id} · Rs. ${r.amount}`);
  save();
  res.json(r);
});

app.get('/api/refunds/patterns', auth, allow('admin', 'manager'), (req, res) => res.json(ext.refundPatterns(db())));

/* ----------------------- Scenario 8: margins ----------------------- */
app.get('/api/margins', auth, allow('admin', 'manager'), (req, res) => {
  const d = db();
  const lines = [];
  d.invoices.filter((i) => i.status !== 'REJECTED').forEach((inv) =>
    (inv.evaluation.lines || []).forEach((l) =>
      lines.push({ ...l, invoiceId: inv.id, number: inv.number, date: inv.date, customer: inv.customer, salespersonId: inv.salespersonId,
        qty: inv.items.find((it) => it.partId === l.partId)?.qty, unitPrice: inv.items.find((it) => it.partId === l.partId)?.unitPrice,
        exception: inv.priceException })
    )
  );
  lines.sort((a, b) => a.marginPct - b.marginPct);
  res.json({ lines, minimums: d.settings.margin });
});

/* ------------------- Scenario 10: collusion ------------------- */
app.get('/api/collusion', auth, allow('admin', 'manager'), (req, res) => {
  const d = db();
  res.json({ buyers: ext.collusionAnalysis(d), quotations: [...d.quotations].sort((a, b) => b.date.localeCompare(a.date)) });
});

app.post('/api/quotations', auth, allow('admin', 'manager', 'procurement'), (req, res) => {
  const b = req.body;
  if (!b.partId || !b.date || !(Number(b.qty) > 0)) return bad(res, 400, 'Choose a part, a date and a quantity.');
  if (!Array.isArray(b.quotes) || b.quotes.filter((q) => q.supplierId && Number(q.unitPrice) > 0).length < 2)
    return bad(res, 400, 'Enter at least two supplier quotes.');
  if (!b.quotes.some((q) => q.supplierId === b.selectedSupplierId)) return bad(res, 400, 'Choose which quote was selected.');
  const quotes = b.quotes.filter((q) => q.supplierId && Number(q.unitPrice) > 0);
  const cheapest = Math.min(...quotes.map((q) => Number(q.unitPrice)));
  const chosen = Number(quotes.find((q) => q.supplierId === b.selectedSupplierId).unitPrice);
  if (chosen > cheapest && !String(b.reason || '').trim()) return bad(res, 400, 'Explain why a more expensive quote was selected.');
  const d = db();
  const result = engine.addQuotation(d, { ...b, quotes, buyerId: req.user.role === 'procurement' ? req.user.id : b.buyerId || req.user.id }, now());
  engine.audit(d, req.user.id, 'QUOTATION_RECORDED', `${result.record.id}`);
  save();
  res.status(201).json(result);
});

/* ------------------------------ alerts ------------------------------ */
app.get('/api/alerts', auth, allow('admin', 'manager'), (req, res) => {
  res.json([...db().alerts].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
});

app.patch('/api/alerts/:id', auth, allow('admin', 'manager'), (req, res) => {
  const data = db();
  const a = data.alerts.find((x) => x.id === req.params.id);
  if (!a) return bad(res, 404, 'Alert not found.');
  const { status, note } = req.body;
  if (status && !['OPEN', 'INVESTIGATING', 'RESOLVED', 'DISMISSED'].includes(status)) return bad(res, 400, 'Unknown status.');
  if (status) a.status = status;
  if (note) a.notes.push({ at: now(), by: req.user.id, text: note });
  a.updatedAt = now();
  engine.audit(data, req.user.id, 'ALERT_UPDATED', `${a.id} → ${a.status}`);
  save();
  res.json(a);
});

/* ----------------------------- dashboard ---------------------------- */
const AREAS = {
  PURCHASING: ['PROCUREMENT', 'THREE_WAY', 'DUPLICATE_PAYMENT', 'BANK_CHANGE', 'COLLUSION'],
  INVENTORY: ['INVENTORY'],
  SALES: ['DISCOUNT', 'REFUND', 'MARGIN'],
  CASH: ['CASH'],
};
const SCENARIOS = Object.values(AREAS).flat();

app.get('/api/dashboard', auth, allow('admin', 'manager'), (req, res) => {
  const d = db();
  const active = d.alerts.filter((a) => ['OPEN', 'INVESTIGATING'].includes(a.status));
  const weight = { high: 26, medium: 12, low: 4 };
  const summarise = (list) => ({
    openAlerts: list.length,
    highAlerts: list.filter((a) => a.severity === 'high').length,
    exposure: list.reduce((s, a) => s + (a.amountAtRisk || 0), 0),
    riskIndex: Math.min(100, list.reduce((s, a) => s + weight[a.severity], 0)),
  });
  const scenarios = Object.fromEntries(SCENARIOS.map((k) => [k, summarise(active.filter((a) => a.scenario === k))]));
  const areas = Object.fromEntries(Object.entries(AREAS).map(([k, list]) => [k, summarise(active.filter((a) => list.includes(a.scenario)))]));

  const end = new Date('2026-12-07T23:59:59Z') < new Date() ? new Date() : new Date('2026-12-07T23:59:59Z');
  const weeks = [];
  for (let i = 9; i >= 0; i--) {
    const to = new Date(end.getTime() - i * 7 * 864e5);
    const from = new Date(to.getTime() - 7 * 864e5);
    const inWeek = d.alerts.filter((a) => new Date(a.createdAt) > from && new Date(a.createdAt) <= to);
    const row = { weekEnding: to.toISOString().slice(0, 10) };
    for (const [k, list] of Object.entries(AREAS)) row[k] = inWeek.filter((a) => list.includes(a.scenario)).reduce((s, a) => s + a.amountAtRisk, 0);
    weeks.push(row);
  }

  res.json({
    totals: {
      exposure: active.reduce((s, a) => s + (a.amountAtRisk || 0), 0),
      openAlerts: active.length,
      highAlerts: active.filter((a) => a.severity === 'high').length,
      pendingApprovals:
        d.invoices.filter((i) => i.status === 'PENDING_APPROVAL').length +
        d.refunds.filter((r) => r.status === 'PENDING_APPROVAL').length +
        d.payments.filter((p) => p.status === 'HELD').length,
      recordsChecked: d.purchases.length + d.stockCounts.length + d.invoices.length + d.supplierInvoices.length + d.payments.length + d.cashUps.length + d.refunds.length,
    },
    areas,
    scenarios,
    trend: weeks,
    recentAlerts: [...active].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 7),
    peopleAtRisk: d.users
      .map((u) => {
        const mine = active.filter((a) => a.subjectUserId === u.id);
        return { id: u.id, name: u.name, title: u.title, alerts: mine.length, exposure: mine.reduce((s, a) => s + a.amountAtRisk, 0), scenarios: [...new Set(mine.map((a) => a.scenario))] };
      })
      .filter((x) => x.alerts)
      .sort((a, b) => b.exposure - a.exposure),
  });
});

/* ------------------------------ settings ---------------------------- */
app.get('/api/settings', auth, (req, res) => res.json(db().settings));

app.put('/api/settings', auth, allow('admin'), (req, res) => {
  const data = db();
  const s = req.body || {};
  for (const group of Object.keys(data.settings)) {
    for (const key of Object.keys(data.settings[group])) {
      const v = s[group]?.[key];
      if (v !== undefined) {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) return bad(res, 400, `${group}.${key} must be a positive number.`);
        data.settings[group][key] = n;
      }
    }
  }
  engine.audit(data, req.user.id, 'SETTINGS_UPDATED', 'Detection thresholds changed');
  save();
  res.json(data.settings);
});

app.get('/api/audit', auth, allow('admin', 'manager'), (req, res) => {
  res.json([...db().auditLog].reverse().slice(0, 200));
});

app.get('/api/health', (req, res) => res.json({ ok: true, database: DB_FILE }));

app.use((err, req, res, next) => {
  console.error(`[${req.method} ${req.originalUrl}]`, err);
  bad(res, 500, `The API hit an error: ${err.message}. Details are in the API terminal.`);
});

// Load the database before accepting requests so problems show up at startup.
try {
  const d = db();
  console.log(`Database loaded: ${d.users.length} users, ${d.alerts.length} alerts`);
} catch (err) {
  console.error(`Could not load the database at ${DB_FILE}:\n  ${err.message}\nFix it or run "npm run seed" in the api folder to recreate it.`);
  process.exit(1);
}

app
  .listen(PORT, () => console.log(`FFDS API on http://localhost:${PORT}  (database: ${DB_FILE})`))
  .on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`Port ${PORT} is already in use. Stop the other process or set PORT to another value.`);
    else console.error(err);
    process.exit(1);
  });
