// @ts-nocheck
// Ported unchanged from the former Node API: plain functions over the in-browser
// database object. The typed boundary is local-api.ts.
// Fraud detection rules for the three implemented scenarios.
// Every function here is pure: it takes the current data + a record and returns
// the evaluation and any alerts that should be raised. The server decides what
// to persist.

export const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

function mean(xs) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}
function stdev(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

/* ------------------------------------------------------------------ *
 * Scenario 1 - Supplier price manipulation
 *   Variance % = (Actual price - Normal price) / Normal price x 100
 *   Overpayment = (Actual - Normal) x Quantity
 *   + statistical check: z-score of the price against earlier purchases
 *     of the same part (simple anomaly detection).
 * ------------------------------------------------------------------ */
export function evaluatePurchase(data, p) {
  const s = data.settings.procurement;
  const part = data.parts.find((x) => x.id === p.partId);
  const normal = part ? part.normalPrice : p.unitPrice;
  const variancePct = normal ? ((p.unitPrice - normal) / normal) * 100 : 0;
  const overpayment = Math.max(0, p.unitPrice - normal) * p.qty;

  const history = data.purchases
    .filter((x) => x.partId === p.partId && x.id !== p.id)
    .map((x) => x.unitPrice);
  const sd = stdev(history);
  const zScore = history.length >= 3 && sd > 0 ? (p.unitPrice - mean(history)) / sd : 0;

  let risk = 'ok';
  if (variancePct > s.highVariancePct) risk = 'high';
  else if (variancePct > s.warnVariancePct) risk = 'medium';
  else if (zScore > s.zScoreLimit) risk = 'medium';

  return {
    normalPrice: normal,
    variancePct: round(variancePct, 1),
    overpayment: Math.round(overpayment),
    zScore: round(zScore, 2),
    risk,
  };
}

export function purchaseAlerts(data, p) {
  const ev = p.evaluation;
  if (ev.risk === 'ok') return [];
  const part = data.parts.find((x) => x.id === p.partId);
  const sup = data.suppliers.find((x) => x.id === p.supplierId);
  const buyer = data.users.find((x) => x.id === p.buyerId);
  const alerts = [
    {
      scenario: 'PROCUREMENT',
      severity: ev.risk,
      title: `${part?.name} bought ${ev.variancePct}% above normal price`,
      detail: `${buyer?.name} paid Rs. ${fmt(p.unitPrice)} per unit to ${sup?.name} against a normal price of Rs. ${fmt(ev.normalPrice)}. Overpayment on ${p.qty} unit(s): Rs. ${fmt(ev.overpayment)}.`,
      refType: 'purchase',
      refId: p.id,
      amountAtRisk: ev.overpayment,
      subjectUserId: p.buyerId,
      key: `PRICE:${p.id}`,
    },
  ];

  // Pattern: same buyer + same supplier repeatedly overpaying.
  const repeat = data.purchases.filter(
    (x) => x.buyerId === p.buyerId && x.supplierId === p.supplierId && x.evaluation && x.evaluation.risk !== 'ok'
  );
  if (repeat.length >= data.settings.procurement.repeatSupplierCount) {
    alerts.push({
      scenario: 'PROCUREMENT',
      severity: 'high',
      title: `Repeated overpricing: ${buyer?.name} ↔ ${sup?.name}`,
      detail: `${repeat.length} flagged purchases between this buyer and supplier. Total overpayment Rs. ${fmt(
        repeat.reduce((a, x) => a + x.evaluation.overpayment, 0)
      )}. Possible kickback arrangement.`,
      refType: 'supplier',
      refId: p.supplierId,
      amountAtRisk: 0, // already counted on the individual purchase alerts
      subjectUserId: p.buyerId,
      key: `SUPPLIER-PATTERN:${p.buyerId}:${p.supplierId}`,
    });
  }
  return alerts;
}

/* ------------------------------------------------------------------ *
 * Scenario 2 - Inventory theft
 *   Expected stock = Opening + Purchases - Sales
 *   Stock variance = Expected - Actual
 *   Loss = Variance x Unit cost
 * ------------------------------------------------------------------ */
export function evaluateStockCount(data, c) {
  const s = data.settings.inventory;
  const part = data.parts.find((x) => x.id === c.partId);
  const unitCost = c.unitCost ?? part?.normalPrice ?? 0;
  const expected = c.opening + c.purchases - c.sales;
  const variance = expected - c.actual; // positive = missing units
  const variancePct = expected ? (variance / expected) * 100 : 0;
  const loss = Math.max(0, variance) * unitCost;

  let risk = 'ok';
  if (variance > 0 && variancePct > s.highVariancePct) risk = 'high';
  else if (variance > 0 && variancePct > s.tolerancePct) risk = 'medium';
  else if (variance < 0 && Math.abs(variancePct) > s.tolerancePct) risk = 'low'; // surplus = recording error

  return { unitCost, expected, variance, variancePct: round(variancePct, 1), loss, risk };
}

export function stockAlerts(data, c) {
  const ev = c.evaluation;
  if (ev.risk === 'ok') return [];
  const part = data.parts.find((x) => x.id === c.partId);
  const wh = data.warehouses.find((x) => x.id === c.warehouseId);
  if (ev.variance < 0) {
    return [
      {
        scenario: 'INVENTORY',
        severity: 'low',
        title: `Stock surplus of ${-ev.variance} × ${part?.name} at ${wh?.name}`,
        detail: `Physical count is higher than records (expected ${ev.expected}, counted ${c.actual}). Likely an unrecorded purchase or a sale entered twice.`,
        refType: 'stockCount',
        refId: c.id,
        amountAtRisk: 0,
        key: `STOCK:${c.id}`,
      },
    ];
  }
  return [
    {
      scenario: 'INVENTORY',
      severity: ev.risk,
      title: `${ev.variance} × ${part?.name} missing at ${wh?.name}`,
      detail: `Expected ${c.opening} + ${c.purchases} − ${c.sales} = ${ev.expected} units, counted ${c.actual}. Loss: ${ev.variance} × Rs. ${fmt(ev.unitCost)} = Rs. ${fmt(ev.loss)}.`,
      refType: 'stockCount',
      refId: c.id,
      amountAtRisk: ev.loss,
      key: `STOCK:${c.id}`,
    },
  ];
}

/* ------------------------------------------------------------------ *
 * Scenario 3 - Unauthorized sales discounts
 *   Discount rate = Discount / Original price x 100
 *   Above the limit the invoice is held until an independent manager approves.
 *   Patterns: repeated high discounts to the same customer, and salespeople
 *   whose average discount is far above their peers.
 * ------------------------------------------------------------------ */
export function evaluateInvoice(data, inv) {
  const s = data.settings.discount;
  const gross = inv.items.reduce((a, it) => a + it.qty * it.unitPrice, 0);
  const discountRate = gross ? (inv.discount / gross) * 100 : 0;
  const needsApproval = discountRate > s.approvalLimitPct;
  return {
    gross,
    net: gross - inv.discount,
    discountRate: round(discountRate, 1),
    needsApproval,
    excessDiscount: needsApproval ? Math.round(inv.discount - (gross * s.approvalLimitPct) / 100) : 0,
    risk: discountRate > s.highDiscountPct ? 'high' : needsApproval ? 'medium' : 'ok',
  };
}

export function invoiceAlerts(data, inv) {
  const ev = inv.evaluation;
  const s = data.settings.discount;
  const sp = data.users.find((x) => x.id === inv.salespersonId);
  const alerts = [];
  if (ev.needsApproval) {
    alerts.push({
      scenario: 'DISCOUNT',
      severity: ev.risk,
      title: `${ev.discountRate}% discount by ${sp?.name} on ${inv.number}`,
      detail: `Rs. ${fmt(inv.discount)} off Rs. ${fmt(ev.gross)} for ${inv.customer}. Policy limit is ${s.approvalLimitPct}% without manager approval; Rs. ${fmt(ev.excessDiscount)} is above the limit.`,
      refType: 'invoice',
      refId: inv.id,
      amountAtRisk: ev.excessDiscount,
      subjectUserId: inv.salespersonId,
      key: `DISCOUNT:${inv.id}`,
    });
  }

  const repeat = data.invoices.filter(
    (x) => x.salespersonId === inv.salespersonId && x.customer === inv.customer && x.evaluation?.needsApproval
  );
  if (ev.needsApproval && repeat.length >= s.repeatCustomerCount) {
    alerts.push({
      scenario: 'DISCOUNT',
      severity: 'high',
      title: `${sp?.name} keeps giving ${inv.customer} high discounts`,
      detail: `${repeat.length} invoices to this customer above the ${s.approvalLimitPct}% limit, totalling Rs. ${fmt(
        repeat.reduce((a, x) => a + x.discount, 0)
      )} in discounts. Check for a personal relationship with the customer.`,
      refType: 'customer',
      refId: inv.customer,
      amountAtRisk: 0, // already counted on the individual invoice alerts
      subjectUserId: inv.salespersonId,
      key: `REPEAT-CUSTOMER:${inv.salespersonId}:${inv.customer}`,
    });
  }

  const peer = salesPatterns(data).employees.find((e) => e.id === inv.salespersonId);
  if (peer && peer.outlier) {
    alerts.push({
      scenario: 'DISCOUNT',
      severity: 'medium',
      title: `${sp?.name} discounts ${peer.peerRatio}× more than peers`,
      detail: `Average discount ${peer.avgRate}% across ${peer.invoices} invoices vs a peer average of ${peer.peerAvgRate}%.`,
      refType: 'employee',
      refId: inv.salespersonId,
      amountAtRisk: 0,
      subjectUserId: inv.salespersonId,
      key: `PEER-OUTLIER:${inv.salespersonId}`,
    });
  }
  return alerts;
}

export function salesPatterns(data) {
  const s = data.settings.discount;
  const sales = data.users.filter((u) => u.role === 'sales');
  const inv = data.invoices.filter((x) => x.status !== 'REJECTED' && x.evaluation);
  const rows = sales.map((u) => {
    const mine = inv.filter((x) => x.salespersonId === u.id);
    const gross = mine.reduce((a, x) => a + x.evaluation.gross, 0);
    const discount = mine.reduce((a, x) => a + x.discount, 0);
    return {
      id: u.id,
      name: u.name,
      code: u.code,
      invoices: mine.length,
      gross,
      discount,
      avgRate: gross ? round((discount / gross) * 100, 1) : 0,
      maxRate: mine.reduce((m, x) => Math.max(m, x.evaluation.discountRate), 0),
      overLimit: mine.filter((x) => x.evaluation.needsApproval).length,
    };
  });
  rows.forEach((r) => {
    const peers = rows.filter((x) => x.id !== r.id && x.invoices > 0);
    const peerGross = peers.reduce((a, x) => a + x.gross, 0);
    const peerDisc = peers.reduce((a, x) => a + x.discount, 0);
    r.peerAvgRate = peerGross ? round((peerDisc / peerGross) * 100, 1) : 0;
    r.peerRatio = r.peerAvgRate ? round(r.avgRate / r.peerAvgRate, 1) : 0;
    r.outlier = r.invoices > 0 && r.peerRatio >= s.peerOutlierRatio;
  });

  const groups = {};
  inv.forEach((x) => {
    const k = `${x.salespersonId}|${x.customer}`;
    groups[k] ??= { salespersonId: x.salespersonId, customer: x.customer, invoices: 0, highDiscount: 0, discount: 0, gross: 0 };
    const g = groups[k];
    g.invoices++;
    g.discount += x.discount;
    g.gross += x.evaluation.gross;
    if (x.evaluation.needsApproval) g.highDiscount++;
  });
  const repeatCustomers = Object.values(groups)
    .filter((g) => g.highDiscount >= 2)
    .map((g) => ({
      ...g,
      salesperson: data.users.find((u) => u.id === g.salespersonId)?.name,
      avgRate: round((g.discount / g.gross) * 100, 1),
      flagged: g.highDiscount >= s.repeatCustomerCount,
    }))
    .sort((a, b) => b.highDiscount - a.highDiscount);

  return { employees: rows, repeatCustomers };
}

function fmt(n) {
  return Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 0 });
}

