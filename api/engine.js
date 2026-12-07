// Shared write helpers used by both the server and the seed script.
const rules = require('./rules');

function nextId(list, prefix) {
  const max = list.reduce((m, r) => {
    const n = parseInt(String(r.id).replace(/\D/g, ''), 10);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

// Adds alerts, de-duplicating by `key`. A pattern alert that is still open is
// refreshed instead of being raised a second time.
function raiseAlerts(data, alerts, at) {
  const created = [];
  for (const a of alerts) {
    const existing = data.alerts.find((x) => x.key === a.key && ['OPEN', 'INVESTIGATING'].includes(x.status));
    if (existing) {
      Object.assign(existing, { title: a.title, detail: a.detail, amountAtRisk: a.amountAtRisk, severity: a.severity, updatedAt: at });
      continue;
    }
    const alert = {
      id: nextId(data.alerts, 'AL-'),
      ...a,
      status: 'OPEN',
      createdAt: at,
      updatedAt: at,
      notes: [],
    };
    data.alerts.push(alert);
    created.push(alert);
  }
  return created;
}

function audit(data, userId, action, detail, at = new Date().toISOString()) {
  data.auditLog.push({ id: nextId(data.auditLog, 'AU-'), at, userId, action, detail });
}

function addPurchase(data, input, at) {
  const p = {
    id: nextId(data.purchases, 'PO-'),
    date: input.date,
    partId: input.partId,
    supplierId: input.supplierId,
    branchId: input.branchId,
    buyerId: input.buyerId,
    qty: Number(input.qty),
    unitPrice: Number(input.unitPrice),
    createdAt: at,
  };
  p.total = p.qty * p.unitPrice;
  p.evaluation = rules.evaluatePurchase(data, p);
  data.purchases.push(p);
  const alerts = raiseAlerts(data, rules.purchaseAlerts(data, p), at);
  return { record: p, alerts };
}

function addStockCount(data, input, at) {
  const c = {
    id: nextId(data.stockCounts, 'SC-'),
    date: input.date,
    warehouseId: input.warehouseId,
    partId: input.partId,
    opening: Number(input.opening),
    purchases: Number(input.purchases),
    sales: Number(input.sales),
    actual: Number(input.actual),
    countedBy: input.countedBy,
    createdAt: at,
  };
  c.evaluation = rules.evaluateStockCount(data, c);
  data.stockCounts.push(c);
  const alerts = raiseAlerts(data, rules.stockAlerts(data, c), at);
  return { record: c, alerts };
}

function addInvoice(data, input, at) {
  const inv = {
    id: nextId(data.invoices, 'IN-'),
    number: '',
    date: input.date,
    branchId: input.branchId,
    salespersonId: input.salespersonId,
    customer: String(input.customer).trim(),
    items: input.items.map((it) => ({ partId: it.partId, qty: Number(it.qty), unitPrice: Number(it.unitPrice) })),
    discount: Number(input.discount) || 0,
    discountReason: input.discountReason || '',
    createdAt: at,
  };
  inv.number = 'INV-' + inv.id.replace('IN-', '');
  inv.evaluation = rules.evaluateInvoice(data, inv);
  inv.status = inv.evaluation.needsApproval ? 'PENDING_APPROVAL' : 'COMPLETED';
  inv.approval = null;
  data.invoices.push(inv);
  const alerts = raiseAlerts(data, rules.invoiceAlerts(data, inv), at);
  return { record: inv, alerts };
}

module.exports = { nextId, raiseAlerts, audit, addPurchase, addStockCount, addInvoice };
