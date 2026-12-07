// Fraud rules for scenarios 4-10. Same contract as rules.js: pure functions
// that take the current data and a record, and return an evaluation and alerts.
const { round } = require('./rules');

const fmt = (n) => Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 0 });
const days = (a, b) => (new Date(b) - new Date(a)) / 864e5;

/* ================================================================== *
 * Scenario 4 - Fake supplier invoices: three-way matching
 *   Purchase order (what we ordered, at what price)
 *   Goods received note (what actually arrived)
 *   Supplier invoice (what the supplier is charging for)
 *   Payable quantity = min(ordered, received) - already invoiced
 *   Overpayment = excess quantity x invoice price + price excess x payable quantity
 * ================================================================== */
function evaluateSupplierInvoice(data, inv) {
  const s = data.settings.threeWay;
  const po = data.purchases.find((p) => p.id === inv.purchaseId);
  if (!po) {
    return {
      orderedQty: 0, receivedQty: 0, alreadyInvoiced: 0, payableQty: 0, poPrice: 0, excessQty: inv.invoicedQty,
      priceVariancePct: 0, overpayment: inv.invoicedQty * inv.unitPrice, risk: 'high',
      checks: { poExists: false, supplierMatches: false, qtyReceived: false, priceMatches: false },
    };
  }
  const receivedQty = data.receipts.filter((r) => r.purchaseId === po.id).reduce((a, r) => a + r.receivedQty, 0);
  const alreadyInvoiced = data.supplierInvoices
    .filter((x) => x.purchaseId === po.id && x.id !== inv.id && x.status !== 'REJECTED')
    .reduce((a, x) => a + x.invoicedQty, 0);
  const payableQty = Math.max(0, Math.min(po.qty, receivedQty) - alreadyInvoiced);
  const excessQty = Math.max(0, inv.invoicedQty - payableQty);
  const priceVariancePct = po.unitPrice ? ((inv.unitPrice - po.unitPrice) / po.unitPrice) * 100 : 0;
  const priceExcess = priceVariancePct > s.priceTolerancePct ? inv.unitPrice - po.unitPrice : 0;
  const overpayment = Math.round(excessQty * inv.unitPrice + priceExcess * Math.min(inv.invoicedQty, payableQty));
  const checks = {
    poExists: true,
    supplierMatches: po.supplierId === inv.supplierId,
    qtyReceived: excessQty === 0,
    priceMatches: priceVariancePct <= s.priceTolerancePct,
  };
  const failed = Object.values(checks).filter((v) => !v).length;
  return {
    orderedQty: po.qty, receivedQty, alreadyInvoiced, payableQty, poPrice: po.unitPrice, excessQty,
    priceVariancePct: round(priceVariancePct, 1), overpayment, checks,
    risk: !checks.supplierMatches || excessQty > 0 ? 'high' : failed ? 'medium' : 'ok',
  };
}

function supplierInvoiceAlerts(data, inv) {
  const ev = inv.evaluation;
  if (ev.risk === 'ok') return [];
  const sup = data.suppliers.find((x) => x.id === inv.supplierId);
  const parts = [];
  if (!ev.checks.poExists) parts.push('no matching purchase order');
  if (ev.checks.poExists && !ev.checks.supplierMatches) parts.push('supplier differs from the purchase order');
  if (ev.excessQty > 0) parts.push(`billed for ${inv.invoicedQty} units but only ${ev.payableQty} received and not yet billed`);
  if (!ev.checks.priceMatches) parts.push(`price ${ev.priceVariancePct}% above the purchase order`);
  return [{
    scenario: 'THREE_WAY',
    severity: ev.risk,
    title: `Invoice ${inv.invoiceNo} from ${sup?.name} fails three-way match`,
    detail: `Ordered ${ev.orderedQty}, received ${ev.receivedQty}, invoiced ${inv.invoicedQty}: ${parts.join('; ')}. Payment blocked. Potential overpayment Rs. ${fmt(ev.overpayment)}.`,
    refType: 'supplierInvoice',
    refId: inv.id,
    amountAtRisk: ev.overpayment,
    subjectUserId: inv.enteredBy,
    key: `THREE-WAY:${inv.id}`,
  }];
}

/* ================================================================== *
 * Scenario 5 - Duplicate supplier payments (exact + fuzzy)
 * Scenario 9 - Supplier bank account changed shortly before a payment
 * ================================================================== */
function normaliseInvoiceNo(no) {
  return String(no || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^INV/, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/^0+/, '');
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

function evaluatePayment(data, p) {
  const s = data.settings.payments;
  const reasons = [];
  const norm = normaliseInvoiceNo(p.invoiceNo);
  const others = data.payments.filter(
    (x) => x.id !== p.id && x.supplierId === p.supplierId && x.status !== 'REJECTED' && Math.abs(days(x.paymentDate, p.paymentDate)) <= s.duplicateWindowDays
  );
  for (const x of others) {
    const xn = normaliseInvoiceNo(x.invoiceNo);
    const sameAmount = Math.abs(x.amount - p.amount) <= Math.max(1, p.amount * 0.005);
    if (xn === norm && sameAmount) {
      reasons.push({ code: 'DUPLICATE', severity: 'high', matchId: x.id, detail: `Same invoice ${x.invoiceNo} and amount already ${x.status === 'PAID' ? 'paid' : 'requested'} on ${x.paymentDate} (${x.id}).` });
    } else if (xn === norm) {
      reasons.push({ code: 'SAME_INVOICE_NO', severity: 'medium', matchId: x.id, detail: `Invoice number already used on ${x.id} for Rs. ${fmt(x.amount)}.` });
    } else if (sameAmount && norm.length >= 3 && levenshtein(xn, norm) <= s.fuzzyMaxDistance) {
      reasons.push({ code: 'POSSIBLE_DUPLICATE', severity: 'medium', matchId: x.id, detail: `Invoice ${p.invoiceNo} looks like ${x.invoiceNo} (${x.id}) for the same amount.` });
    }
  }
  const sup = data.suppliers.find((x) => x.id === p.supplierId);
  const bank = sup?.bank;
  if (bank?.changedAt && !bank.verified && days(bank.changedAt, p.paymentDate) <= s.bankChangeHoldDays && days(bank.changedAt, p.paymentDate) >= -1) {
    reasons.push({
      code: 'BANK_CHANGE', severity: 'high', matchId: sup.id,
      detail: `Bank account changed on ${bank.changedAt.slice(0, 10)} and not yet verified with the supplier through a previously established contact.`,
    });
  }
  const risk = reasons.some((r) => r.severity === 'high') ? 'high' : reasons.length ? 'medium' : 'ok';
  return { normalisedNo: norm, reasons, risk };
}

function paymentAlerts(data, p) {
  const sup = data.suppliers.find((x) => x.id === p.supplierId);
  return p.evaluation.reasons.map((r) =>
    r.code === 'BANK_CHANGE'
      ? {
          scenario: 'BANK_CHANGE', severity: 'high',
          title: `Rs. ${fmt(p.amount)} payment to ${sup?.name} held: bank account just changed`,
          detail: `${r.detail} Payment requested ${p.paymentDate}. Possible payment diversion or business email compromise.`,
          refType: 'payment', refId: p.id, amountAtRisk: p.amount, subjectUserId: sup?.bank?.changedBy, key: `BANK:${p.id}`,
        }
      : {
          scenario: 'DUPLICATE_PAYMENT', severity: r.severity,
          title: r.code === 'POSSIBLE_DUPLICATE' ? `Possible duplicate: ${sup?.name} ${p.invoiceNo}` : `Duplicate payment: ${sup?.name} ${p.invoiceNo}`,
          detail: `${r.detail} Payment of Rs. ${fmt(p.amount)} is on hold.`,
          refType: 'payment', refId: p.id, amountAtRisk: r.code === 'SAME_INVOICE_NO' ? 0 : p.amount, subjectUserId: p.requestedBy,
          key: `DUP:${p.id}:${r.matchId}`,
        }
  );
}

/* ================================================================== *
 * Scenario 6 - Cash theft by cashiers: daily cash reconciliation
 *   Expected cash = opening float + recorded sales - credit - card - LANKAQR
 *                   - approved cash expenses - cash refunds - cash kept on site
 *   Cash variance = expected cash - actual cash deposited
 * ================================================================== */
function evaluateCashUp(data, c) {
  const s = data.settings.cash;
  const expected =
    c.openingFloat + c.recordedSales - c.creditSales - c.cardPayments - c.qrPayments - c.cashExpenses - c.cashRefunds - c.cashHeldOnSite;
  const variance = expected - c.deposited; // positive = cash missing
  let risk = 'ok';
  if (variance > s.highVarianceLkr) risk = 'high';
  else if (variance > s.toleranceLkr) risk = 'medium';
  else if (variance < -s.toleranceLkr) risk = 'low';
  return { expected, variance, variancePct: expected ? round((variance / expected) * 100, 1) : 0, risk };
}

function cashAlerts(data, c) {
  const ev = c.evaluation;
  const alerts = [];
  const who = data.users.find((u) => u.id === c.cashierId);
  const br = data.branches.find((b) => b.id === c.branchId);
  if (ev.risk !== 'ok') {
    alerts.push({
      scenario: 'CASH',
      severity: ev.risk,
      title: ev.variance > 0 ? `Rs. ${fmt(ev.variance)} cash short: ${who?.name}, ${br?.name}` : `Rs. ${fmt(-ev.variance)} cash over: ${who?.name}, ${br?.name}`,
      detail: `${c.date}: expected deposit Rs. ${fmt(ev.expected)}, actual Rs. ${fmt(c.deposited)}.${ev.variance < 0 ? ' A surplus usually means an unrecorded sale.' : ''}`,
      refType: 'cashUp', refId: c.id, amountAtRisk: Math.max(0, ev.variance), subjectUserId: c.cashierId, key: `CASH:${c.id}`,
    });
  }
  // Pattern: repeated shortages by the same cashier in the last 30 days.
  const shorts = data.cashUps.filter(
    (x) => x.cashierId === c.cashierId && x.evaluation.variance > data.settings.cash.toleranceLkr && Math.abs(days(x.date, c.date)) <= 30
  );
  if (shorts.length >= data.settings.cash.repeatShortageCount) {
    alerts.push({
      scenario: 'CASH', severity: 'high',
      title: `${who?.name} has been short ${shorts.length} times in 30 days`,
      detail: `Total shortage Rs. ${fmt(shorts.reduce((a, x) => a + x.evaluation.variance, 0))}. Repeated small shortages are a common skimming pattern.`,
      refType: 'cashier', refId: c.cashierId, amountAtRisk: 0, subjectUserId: c.cashierId, key: `CASH-PATTERN:${c.cashierId}`,
    });
  }
  return alerts;
}

/* ================================================================== *
 * Scenario 7 - Fake customer refunds
 * Checks: original invoice exists, customer matches, item was bought,
 * part came back into stock, amount is correct, independently approved.
 * ================================================================== */
function evaluateRefund(data, r) {
  const inv = data.invoices.find((i) => i.number.toUpperCase() === String(r.invoiceNumber).trim().toUpperCase());
  const line = inv?.items.find((it) => it.partId === r.partId);
  const earlier = data.refunds
    .filter((x) => x.id !== r.id && x.invoiceNumber === r.invoiceNumber && x.partId === r.partId && x.status !== 'REJECTED')
    .reduce((a, x) => a + x.qty, 0);
  const share = inv ? inv.evaluation.net / inv.evaluation.gross : 1;
  const maxRefundable = line ? Math.round(Math.max(0, line.qty - earlier) * line.unitPrice * share) : 0;
  const perUnit = line ? line.unitPrice * share : 0;
  const ret = data.stockReturns.find((x) => x.id.toUpperCase() === String(r.returnNoteNo || '').trim().toUpperCase());

  const checks = {
    invoiceExists: !!inv,
    customerMatches: !!inv && inv.customer.toLowerCase() === String(r.customer).trim().toLowerCase(),
    itemPurchased: !!line && line.qty - earlier >= r.qty,
    returnedToStock: !!ret && ret.partId === r.partId && ret.qty >= r.qty,
    amountCorrect: !!line && r.amount <= Math.round(perUnit * r.qty) + 1,
    independentApproval: r.approval ? r.approval.by !== r.processedBy && r.approval.decision === 'APPROVED' : null, // null = not decided yet
  };
  const failed = Object.entries(checks).filter(([, v]) => v === false).map(([k]) => k);
  const serious = failed.filter((k) => k !== 'amountCorrect');
  return {
    invoiceId: inv?.id ?? null,
    maxRefundable,
    checks,
    failed,
    risk: serious.length ? 'high' : failed.length ? 'medium' : 'ok',
  };
}

const CHECK_TEXT = {
  invoiceExists: 'the original invoice does not exist',
  customerMatches: 'the customer is not the one on the invoice',
  itemPurchased: 'the part (or that quantity) was not on the invoice',
  returnedToStock: 'no warehouse return note shows the part came back',
  amountCorrect: 'the amount is more than the customer paid',
  independentApproval: 'it was approved by the same person who processed it',
};

function refundAlerts(data, r) {
  const alerts = [];
  const who = data.users.find((u) => u.id === r.processedBy);
  if (r.evaluation.failed.length) {
    alerts.push({
      scenario: 'REFUND', severity: r.evaluation.risk,
      title: `Refund ${r.id} of Rs. ${fmt(r.amount)} by ${who?.name} fails ${r.evaluation.failed.length} check${r.evaluation.failed.length > 1 ? 's' : ''}`,
      detail: `Against ${r.invoiceNumber} for ${r.customer}: ${r.evaluation.failed.map((k) => CHECK_TEXT[k]).join('; ')}.`,
      refType: 'refund', refId: r.id, amountAtRisk: r.amount, subjectUserId: r.processedBy, key: `REFUND:${r.id}`,
    });
  }
  const pattern = refundPatterns(data).employees.find((e) => e.id === r.processedBy);
  if (pattern?.outlier) {
    alerts.push({
      scenario: 'REFUND', severity: 'high',
      title: `${who?.name}'s refunds are ${pattern.refundRatePct}% of their sales`,
      detail: `Rs. ${fmt(pattern.refundValue)} refunded against Rs. ${fmt(pattern.salesValue)} of own sales; other salespeople average ${pattern.peerRatePct}%.`,
      refType: 'employee', refId: r.processedBy, amountAtRisk: 0, subjectUserId: r.processedBy, key: `REFUND-PATTERN:${r.processedBy}`,
    });
  }
  return alerts;
}

function refundPatterns(data) {
  const s = data.settings.refunds;
  const staff = data.users.filter((u) => u.role === 'sales');
  const rows = staff.map((u) => {
    const sales = data.invoices.filter((i) => i.salespersonId === u.id && i.status !== 'REJECTED' && i.evaluation);
    const salesValue = sales.reduce((a, i) => a + i.evaluation.net, 0);
    const refunds = data.refunds.filter((x) => x.processedBy === u.id && x.status !== 'REJECTED');
    const refundValue = refunds.reduce((a, x) => a + x.amount, 0);
    return {
      id: u.id, name: u.name, code: u.code, handlesReturns: !!u.handlesReturns, salesValue, refundValue, refunds: refunds.length,
      failedChecks: refunds.filter((x) => x.evaluation.failed.length).length,
      refundRatePct: salesValue ? round((refundValue / salesValue) * 100, 1) : refundValue ? 100 : 0,
    };
  });
  rows.forEach((r) => {
    const peers = rows.filter((x) => x.id !== r.id);
    const ps = peers.reduce((a, x) => a + x.salesValue, 0);
    const pr = peers.reduce((a, x) => a + x.refundValue, 0);
    r.peerRatePct = ps ? round((pr / ps) * 100, 1) : 0;
    // Staff assigned to the returns desk are expected to process more refunds.
    const allowance = r.handlesReturns ? 2 : 1;
    r.allowedRatePct = s.maxRefundRatePct * allowance;
    r.outlier = r.refunds > 0 && r.refundRatePct > r.allowedRatePct && r.refundRatePct >= Math.max(1, r.peerRatePct) * s.peerOutlierRatio * allowance;
  });
  return { employees: rows };
}

/* ================================================================== *
 * Scenario 8 - Selling below cost / below minimum margin
 *   Gross profit = selling price - cost;  Gross margin = profit / revenue x 100
 *   Revenue is the line value after its share of the invoice discount.
 * ================================================================== */
function evaluateMargins(data, inv, gross) {
  const minByCat = data.settings.margin;
  const share = gross ? (gross - (inv.discount || 0)) / gross : 1;
  return inv.items.map((it) => {
    const part = data.parts.find((p) => p.id === it.partId);
    const revenue = it.qty * it.unitPrice * share;
    const cost = it.qty * (part?.normalPrice ?? 0);
    const profit = revenue - cost;
    const marginPct = revenue ? (profit / revenue) * 100 : 0;
    const minMarginPct = minByCat[part?.category] ?? minByCat.default;
    const below = marginPct < minMarginPct;
    return {
      partId: it.partId, revenue: Math.round(revenue), cost, profit: Math.round(profit),
      marginPct: round(marginPct, 1), minMarginPct, below,
      risk: !below ? 'ok' : profit < 0 ? 'high' : 'medium',
      shortfall: below ? Math.round((minMarginPct / 100) * revenue - profit) : 0,
    };
  });
}

function marginAlerts(data, inv) {
  const sp = data.users.find((u) => u.id === inv.salespersonId);
  // Approved clearance sales and promotions are exceptions: shown on the
  // margins page for review, but they do not raise alerts.
  if (inv.priceException?.type) return [];
  return (inv.evaluation.lines || [])
    .filter((l) => l.below)
    .map((l) => {
      const part = data.parts.find((p) => p.id === l.partId);
      const exception = null;
      return {
        scenario: 'MARGIN',
        severity: exception ? 'low' : l.risk,
        title: l.profit < 0
          ? `${part?.name} sold Rs. ${fmt(-l.profit)} below cost on ${inv.number}`
          : `${part?.name} sold at ${l.marginPct}% margin on ${inv.number}`,
        detail: `${sp?.name} sold to ${inv.customer}: revenue Rs. ${fmt(l.revenue)}, cost Rs. ${fmt(l.cost)}, margin ${l.marginPct}% against a ${l.minMarginPct}% minimum for ${part?.category}.` +
          (exception ? ` Recorded as an approved ${exception.toLowerCase()} (${inv.priceException.reference}).` : ''),
        refType: 'invoice', refId: inv.id,
        amountAtRisk: exception ? 0 : l.profit < 0 ? -l.profit : l.shortfall,
        subjectUserId: inv.salespersonId,
        key: `MARGIN:${inv.id}:${l.partId}`,
      };
    });
}

/* ================================================================== *
 * Scenario 10 - Employee and supplier collusion
 * Indicators: supplier concentration, price premium over other suppliers,
 * cheaper quotations rejected, self-approved orders, shared contact details.
 * Exclusive distribution agreements explain concentration and lower the risk.
 * ================================================================== */
function collusionAnalysis(data) {
  const s = data.settings.collusion;
  const buyers = data.users.filter((u) => u.role === 'procurement');
  const results = [];
  for (const b of buyers) {
    const pos = data.purchases.filter((p) => p.buyerId === b.id);
    if (pos.length < s.minOrders) continue;
    const bySup = {};
    pos.forEach((p) => {
      bySup[p.supplierId] ??= { supplierId: p.supplierId, orders: 0, value: 0 };
      bySup[p.supplierId].orders++;
      bySup[p.supplierId].value += p.total;
    });
    const mix = Object.values(bySup)
      .map((x) => ({ ...x, sharePct: round((x.orders / pos.length) * 100, 1), name: data.suppliers.find((y) => y.id === x.supplierId)?.name }))
      .sort((a, b2) => b2.orders - a.orders);
    const top = mix[0];
    const sup = data.suppliers.find((x) => x.id === top.supplierId);
    const topPos = pos.filter((p) => p.supplierId === top.supplierId);

    // Premium: this buyer's average variance with the top supplier vs everyone's purchases of the same parts elsewhere.
    const topVar = topPos.reduce((a, p) => a + p.evaluation.variancePct, 0) / topPos.length;
    const parts = new Set(topPos.map((p) => p.partId));
    const elsewhere = data.purchases.filter((p) => parts.has(p.partId) && p.supplierId !== top.supplierId);
    const elseVar = elsewhere.length ? elsewhere.reduce((a, p) => a + p.evaluation.variancePct, 0) / elsewhere.length : 0;
    const premiumPct = round(topVar - elseVar, 1);
    const extraCost = Math.round(topPos.reduce((a, p) => a + Math.max(0, (premiumPct / 100) * p.evaluation.normalPrice * p.qty), 0));

    const quotes = data.quotations.filter((q) => q.buyerId === b.id);
    const bypassed = quotes.filter((q) => {
      const cheapest = Math.min(...q.quotes.map((x) => x.unitPrice));
      const chosen = q.quotes.find((x) => x.supplierId === q.selectedSupplierId)?.unitPrice ?? cheapest;
      return chosen > cheapest;
    });
    const bypassedCost = bypassed.reduce((a, q) => {
      const cheapest = Math.min(...q.quotes.map((x) => x.unitPrice));
      const chosen = q.quotes.find((x) => x.supplierId === q.selectedSupplierId).unitPrice;
      return a + (chosen - cheapest) * q.qty;
    }, 0);
    const selfApproved = topPos.filter((p) => p.approvedBy === b.id).length;
    const conflict = !!(b.phone && sup?.contact?.phone && b.phone.replace(/\D/g, '') === sup.contact.phone.replace(/\D/g, ''));
    const exclusiveShare = topPos.length ? topPos.filter((p) => (sup?.exclusiveParts || []).includes(p.partId)).length / topPos.length : 0;

    const indicators = [];
    if (top.sharePct >= s.concentrationPct) indicators.push(`${top.sharePct}% of orders go to one supplier`);
    if (premiumPct >= s.premiumPct) indicators.push(`prices ${premiumPct}% higher than other suppliers for the same parts`);
    if (bypassed.length) indicators.push(`${bypassed.length} cheaper quotation${bypassed.length > 1 ? 's' : ''} rejected`);
    if (selfApproved) indicators.push(`${selfApproved} order${selfApproved > 1 ? 's' : ''} approved by the buyer themselves`);
    if (conflict) indicators.push('buyer shares a phone number with the supplier contact');
    const concentrated = top.sharePct >= s.concentrationPct;
    const explained = exclusiveShare >= 0.6;
    let risk = 'ok';
    if (concentrated && !explained) risk = indicators.length >= 3 ? 'high' : indicators.length >= 2 ? 'medium' : 'low';
    else if (concentrated && explained) risk = 'low';

    results.push({
      buyerId: b.id, buyer: b.name, orders: pos.length, value: pos.reduce((a, p) => a + p.total, 0), mix,
      topSupplierId: top.supplierId, topSupplier: top.name, topSharePct: top.sharePct,
      premiumPct, extraCost, quotations: quotes.length, bypassed: bypassed.length, bypassedCost,
      selfApproved, topOrders: topPos.length, conflict, exclusiveSharePct: round(exclusiveShare * 100, 0),
      explained, indicators, risk,
    });
  }
  return results.sort((a, b) => ({ high: 0, medium: 1, low: 2, ok: 3 })[a.risk] - ({ high: 0, medium: 1, low: 2, ok: 3 })[b.risk]);
}

function collusionAlerts(data) {
  return collusionAnalysis(data)
    .filter((r) => r.risk !== 'ok')
    .map((r) => ({
      scenario: 'COLLUSION',
      severity: r.risk,
      title: `${r.buyer} sends ${r.topSharePct}% of orders to ${r.topSupplier}`,
      detail: `${r.indicators.join('; ')}.` +
        (r.explained ? ' Most of these parts are covered by an exclusive distribution agreement, which may explain the pattern.' : ' Concentration alone is not fraud, but no exclusive agreement covers these parts.'),
      refType: 'buyer', refId: r.buyerId,
      amountAtRisk: Math.max(r.extraCost, r.bypassedCost), // the quotes cover some of the same orders, so don't add them
      subjectUserId: r.buyerId,
      key: `COLLUSION:${r.buyerId}:${r.topSupplierId}`,
    }));
}

module.exports = {
  evaluateSupplierInvoice, supplierInvoiceAlerts,
  normaliseInvoiceNo, levenshtein, evaluatePayment, paymentAlerts,
  evaluateCashUp, cashAlerts,
  evaluateRefund, refundAlerts, refundPatterns,
  evaluateMargins, marginAlerts,
  collusionAnalysis, collusionAlerts,
};
