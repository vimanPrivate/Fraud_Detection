// Financial Fraud Detection System - REST API over a JSON file database.
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { db, save, DB_FILE } = require('./db');
const engine = require('./engine');
const rules = require('./rules');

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
app.post('/api/auth/login', (req, res) => {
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
});

app.get('/api/auth/me', auth, (req, res) => res.json(publicUser(req.user)));

/* --------------------------- master data --------------------------- */
app.get('/api/lookups', auth, (req, res) => {
  const d = db();
  res.json({
    company: d.meta.company,
    parts: d.parts,
    suppliers: d.suppliers,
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
  const result = engine.addPurchase(data, { ...req.body, branchId: req.user.branchId, buyerId: req.user.id }, now());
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
app.get('/api/dashboard', auth, allow('admin', 'manager'), (req, res) => {
  const d = db();
  const active = d.alerts.filter((a) => ['OPEN', 'INVESTIGATING'].includes(a.status));
  const weight = { high: 26, medium: 12, low: 4 };
  const scenario = (key) => {
    const list = active.filter((a) => a.scenario === key);
    return {
      openAlerts: list.length,
      exposure: list.reduce((s, a) => s + (a.amountAtRisk || 0), 0),
      riskIndex: Math.min(100, list.reduce((s, a) => s + weight[a.severity], 0)),
    };
  };

  // Last 10 weeks of detected loss/exposure, by scenario.
  const end = new Date('2026-12-07T23:59:59Z') < new Date() ? new Date() : new Date('2026-12-07T23:59:59Z');
  const weeks = [];
  for (let i = 9; i >= 0; i--) {
    const to = new Date(end.getTime() - i * 7 * 864e5);
    const from = new Date(to.getTime() - 7 * 864e5);
    const inWeek = d.alerts.filter((a) => new Date(a.createdAt) > from && new Date(a.createdAt) <= to);
    weeks.push({
      weekEnding: to.toISOString().slice(0, 10),
      PROCUREMENT: inWeek.filter((a) => a.scenario === 'PROCUREMENT').reduce((s, a) => s + a.amountAtRisk, 0),
      INVENTORY: inWeek.filter((a) => a.scenario === 'INVENTORY').reduce((s, a) => s + a.amountAtRisk, 0),
      DISCOUNT: inWeek.filter((a) => a.scenario === 'DISCOUNT').reduce((s, a) => s + a.amountAtRisk, 0),
    });
  }

  res.json({
    totals: {
      exposure: active.reduce((s, a) => s + (a.amountAtRisk || 0), 0),
      openAlerts: active.length,
      highAlerts: active.filter((a) => a.severity === 'high').length,
      pendingApprovals: d.invoices.filter((i) => i.status === 'PENDING_APPROVAL').length,
      purchasesReviewed: d.purchases.length,
      stockCounts: d.stockCounts.length,
      invoices: d.invoices.length,
    },
    scenarios: { PROCUREMENT: scenario('PROCUREMENT'), INVENTORY: scenario('INVENTORY'), DISCOUNT: scenario('DISCOUNT') },
    trend: weeks,
    recentAlerts: [...active].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6),
    peopleAtRisk: d.users
      .map((u) => {
        const mine = active.filter((a) => a.subjectUserId === u.id);
        return { id: u.id, name: u.name, title: u.title, alerts: mine.length, exposure: mine.reduce((s, a) => s + a.amountAtRisk, 0) };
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

app.use((err, req, res, next) => {
  console.error(err);
  bad(res, 500, 'The server could not complete this request.');
});

app.listen(PORT, () => console.log(`FFDS API on http://localhost:${PORT}  (database: ${DB_FILE})`));
