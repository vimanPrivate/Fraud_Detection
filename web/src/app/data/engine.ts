// @ts-nocheck
// Ported unchanged from the former Node API: plain functions over the in-browser
// database object. The typed boundary is local-api.ts.
// Shared write helpers used by both the server and the seed script.
import * as rules from './rules';
import * as ext from './rules-ext';

export function nextId(list, prefix) {
  const max = list.reduce((m, r) => {
    const n = parseInt(String(r.id).replace(/\D/g, ''), 10);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

// Adds alerts, de-duplicating by `key`. A pattern alert that is still open is
// refreshed instead of being raised a second time.
export function raiseAlerts(data, alerts, at) {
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

export function audit(data, userId, action, detail, at = new Date().toISOString()) {
  data.auditLog.push({ id: nextId(data.auditLog, 'AU-'), at, userId, action, detail });
}

export function addPurchase(data, input, at) {
  const p = {
    id: nextId(data.purchases, 'PO-'),
    date: input.date,
    partId: input.partId,
    supplierId: input.supplierId,
    branchId: input.branchId,
    buyerId: input.buyerId,
    qty: Number(input.qty),
    unitPrice: Number(input.unitPrice),
    approvedBy: input.approvedBy || null,
    quotationId: input.quotationId || null,
    createdAt: at,
  };
  p.total = p.qty * p.unitPrice;
  p.evaluation = rules.evaluatePurchase(data, p);
  data.purchases.push(p);
  const alerts = raiseAlerts(data, [...rules.purchaseAlerts(data, p), ...(input.skipCollusion ? [] : ext.collusionAlerts(data))], at);
  return { record: p, alerts };
}

export function addStockCount(data, input, at) {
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

export function addInvoice(data, input, at) {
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
    priceException: input.priceException?.type ? { type: input.priceException.type, reference: String(input.priceException.reference || '').trim() } : null,
    createdAt: at,
  };
  inv.number = 'INV-' + inv.id.replace('IN-', '');
  inv.evaluation = rules.evaluateInvoice(data, inv);
  inv.evaluation.lines = ext.evaluateMargins(data, inv, inv.evaluation.gross);
  inv.evaluation.belowMargin = inv.evaluation.lines.some((l) => l.below);
  // Held for a manager when the discount is over the limit, or when the admin has
  // switched on "every sales invoice needs branch manager approval".
  const allNeedApproval = !!data.settings.approvals?.allSalesInvoices;
  inv.approvalReason = inv.evaluation.needsApproval ? 'DISCOUNT' : allNeedApproval ? 'POLICY' : null;
  inv.status = inv.approvalReason ? 'PENDING_APPROVAL' : 'COMPLETED';
  inv.approval = null;
  data.invoices.push(inv);
  const alerts = raiseAlerts(data, [...rules.invoiceAlerts(data, inv), ...ext.marginAlerts(data, inv)], at);
  return { record: inv, alerts };
}

/* ---------- Scenario 4: goods received + supplier invoices ---------- */
export function addReceipt(data, input, at) {
  const r = {
    id: nextId(data.receipts, 'GRN-'),
    purchaseId: input.purchaseId,
    date: input.date,
    receivedQty: Number(input.receivedQty),
    receivedBy: input.receivedBy,
    note: input.note || '',
    createdAt: at,
  };
  data.receipts.push(r);
  return { record: r, alerts: [] };
}

export function addSupplierInvoice(data, input, at) {
  const po = data.purchases.find((p) => p.id === input.purchaseId);
  const inv = {
    id: nextId(data.supplierInvoices, 'SI-'),
    supplierId: input.supplierId || po?.supplierId,
    invoiceNo: String(input.invoiceNo).trim(),
    invoiceDate: input.invoiceDate,
    purchaseId: input.purchaseId,
    invoicedQty: Number(input.invoicedQty),
    unitPrice: Number(input.unitPrice),
    enteredBy: input.enteredBy,
    createdAt: at,
  };
  inv.amount = inv.invoicedQty * inv.unitPrice;
  inv.evaluation = ext.evaluateSupplierInvoice(data, inv);
  // A mismatch is always blocked. A clean match is paid straight away unless the
  // admin has switched on "supplier invoices need branch manager approval".
  inv.branchId = po?.branchId ?? null;
  inv.status = inv.evaluation.risk !== 'ok' ? 'BLOCKED' : data.settings.approvals?.supplierInvoices ? 'PENDING_APPROVAL' : 'MATCHED';
  inv.approval = null;
  data.supplierInvoices.push(inv);
  const alerts = raiseAlerts(data, ext.supplierInvoiceAlerts(data, inv), at);
  return { record: inv, alerts };
}

/* ---------- Scenarios 5 + 9: supplier payments ---------- */
export function addPayment(data, input, at) {
  const p = {
    id: nextId(data.payments, 'PAY-'),
    supplierId: input.supplierId,
    invoiceNo: String(input.invoiceNo).trim(),
    invoiceDate: input.invoiceDate,
    amount: Number(input.amount),
    paymentDate: input.paymentDate,
    requestedBy: input.requestedBy,
    createdAt: at,
  };
  p.evaluation = ext.evaluatePayment(data, p);
  p.status = input.status || (p.evaluation.reasons.length ? 'HELD' : 'CLEARED');
  p.decision = null;
  data.payments.push(p);
  const alerts = raiseAlerts(data, ext.paymentAlerts(data, p), at);
  return { record: p, alerts };
}

export function changeBank(data, supplierId, input, userId, at) {
  const sup = data.suppliers.find((s) => s.id === supplierId);
  const prev = sup.bank ? { bankName: sup.bank.bankName, accountNo: sup.bank.accountNo } : null;
  sup.bank = {
    bankName: String(input.bankName).trim(),
    accountNo: String(input.accountNo).trim(),
    changedAt: at,
    changedBy: userId,
    requestChannel: input.requestChannel || 'Email',
    verified: false,
    previous: prev,
  };
  const alerts = raiseAlerts(data, [{
    scenario: 'BANK_CHANGE', severity: 'medium',
    title: `Bank account changed for ${sup.name}`,
    detail: `Changed from ${prev ? prev.bankName + ' ' + mask(prev.accountNo) : 'none'} to ${sup.bank.bankName} ${mask(sup.bank.accountNo)} after a request by ${sup.bank.requestChannel.toLowerCase()}. Payments are held until someone else verifies it with the supplier.`,
    refType: 'supplier', refId: sup.id, amountAtRisk: 0, subjectUserId: userId, key: `BANK-CHANGE:${sup.id}:${at}`,
  }], at);
  return { record: sup, alerts };
}

export function verifyBank(data, supplierId, input, userId, at) {
  const sup = data.suppliers.find((s) => s.id === supplierId);
  Object.assign(sup.bank, { verified: true, verifiedAt: at, verifiedBy: userId, verificationMethod: input.method, verificationNote: input.note || '' });
  // Lift the bank-change hold from payments to this supplier.
  const released = [];
  for (const p of data.payments.filter((x) => x.supplierId === supplierId && x.status === 'HELD')) {
    p.evaluation.reasons = p.evaluation.reasons.filter((r) => r.code !== 'BANK_CHANGE');
    p.evaluation.risk = p.evaluation.reasons.some((r) => r.severity === 'high') ? 'high' : p.evaluation.reasons.length ? 'medium' : 'ok';
    if (!p.evaluation.reasons.length) { p.status = 'CLEARED'; released.push(p.id); }
  }
  data.alerts
    .filter((a) => a.scenario === 'BANK_CHANGE' && (a.refId === supplierId || released.includes(a.refId)) && a.status !== 'RESOLVED')
    .forEach((a) => {
      a.status = 'RESOLVED';
      a.updatedAt = at;
      a.notes.push({ at, by: userId, text: `Bank account verified via ${input.method}. ${input.note || ''}`.trim() });
    });
  return { record: sup, released };
}

export const mask = (acc) => (acc ? '••••' + String(acc).slice(-4) : '');

/* ---------- Scenario 6: cash reconciliation ---------- */
export function addCashUp(data, input, at) {
  const n = (k) => Number(input[k]) || 0;
  const c = {
    id: nextId(data.cashUps, 'CU-'),
    date: input.date,
    branchId: input.branchId,
    cashierId: input.cashierId,
    openingFloat: n('openingFloat'), recordedSales: n('recordedSales'), creditSales: n('creditSales'),
    cardPayments: n('cardPayments'), qrPayments: n('qrPayments'), cashExpenses: n('cashExpenses'),
    cashRefunds: n('cashRefunds'), cashHeldOnSite: n('cashHeldOnSite'), deposited: n('deposited'),
    note: input.note || '',
    createdAt: at,
  };
  c.evaluation = ext.evaluateCashUp(data, c);
  data.cashUps.push(c);
  const alerts = raiseAlerts(data, ext.cashAlerts(data, c), at);
  return { record: c, alerts };
}

/* ---------- Scenario 7: returns + refunds ---------- */
export function addStockReturn(data, input, at) {
  const r = {
    id: nextId(data.stockReturns, 'RN-'),
    date: input.date,
    invoiceNumber: String(input.invoiceNumber || '').trim().toUpperCase(),
    partId: input.partId,
    qty: Number(input.qty),
    condition: input.condition || 'Resaleable',
    receivedBy: input.receivedBy,
    createdAt: at,
  };
  data.stockReturns.push(r);
  return { record: r, alerts: [] };
}

export function addRefund(data, input, at) {
  const r = {
    id: nextId(data.refunds, 'RF-'),
    date: input.date,
    invoiceNumber: String(input.invoiceNumber).trim().toUpperCase(),
    customer: String(input.customer).trim(),
    partId: input.partId,
    qty: Number(input.qty),
    amount: Number(input.amount),
    returnNoteNo: String(input.returnNoteNo || '').trim().toUpperCase(),
    reason: input.reason || '',
    processedBy: input.processedBy,
    createdAt: at,
    status: 'PENDING_APPROVAL',
    approval: null,
  };
  if (input.approval) { r.approval = input.approval; r.status = input.approval.decision; }
  r.evaluation = ext.evaluateRefund(data, r);
  data.refunds.push(r);
  const alerts = raiseAlerts(data, ext.refundAlerts(data, r), at);
  return { record: r, alerts };
}


export function addQuotation(data, input, at) {
  const q = {
    id: nextId(data.quotations, 'RFQ-'),
    date: input.date,
    buyerId: input.buyerId,
    partId: input.partId,
    qty: Number(input.qty),
    quotes: input.quotes.map((x) => ({ supplierId: x.supplierId, unitPrice: Number(x.unitPrice) })),
    selectedSupplierId: input.selectedSupplierId,
    reason: input.reason || '',
    createdAt: at,
  };
  data.quotations.push(q);
  return { record: q, alerts: raiseAlerts(data, ext.collusionAlerts(data), at) };
}

