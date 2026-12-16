/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Scenario 11 - Bank reconciliation.
 * Matches each bank statement line to what the system recorded:
 *   credits (money in)  ↔ cashier deposits from the daily cash-ups
 *   debits  (money out) ↔ supplier payments
 * and reports the differences that point to fraud or error.
 */
import { normaliseInvoiceNo } from './rules-ext';

type Db = any;

export type LineStatus =
  | 'MATCHED'            // agrees with a record
  | 'BANK_CHARGE'        // small bank fee, nothing to match
  | 'UNRECORDED_DEBIT'   // money left the bank with no payment record
  | 'HELD_PAID'          // a payment the system held or rejected left the bank
  | 'PAID_TWICE'         // second debit for a payment already matched
  | 'WRONG_ACCOUNT'      // paid to an account that is not the supplier's
  | 'UNRECORDED_CREDIT'; // money came in with no record

export interface ReconLine {
  id: string; row: number; date: string; description: string; reference: string;
  debit: number; credit: number; balance: number | null;
  status: LineStatus; match: { type: 'cashUp' | 'payment'; id: string } | null; note: string;
}
export interface MissingRecord { type: 'cashUp' | 'payment'; id: string; date: string; amount: number; label: string; }
export interface ReconResult {
  periodFrom: string; periodTo: string; lines: ReconLine[];
  missingDeposits: MissingRecord[]; missingPayments: MissingRecord[];
  totals: { credits: number; debits: number; matched: number; exceptions: number };
}

const DAY = 864e5;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const fmt = (n: number) => Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 2 });
const words = (s: string) => (s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3);
const digitsRuns = (s: string) => ((s || '').replace(/[\s-]/g, '').match(/\d{8,}/g) ?? []);

export function reconcile(d: Db, input: { date: string; description: string; reference: string; debit: number; credit: number; balance: number | null; row: number }[], idPrefix: string): ReconResult {
  const s = d.settings.bank;
  const tol = Number(s.amountToleranceLkr) || 0;
  const win = Number(s.dateWindowDays) || 0;
  const sameAmount = (a: number, b: number) => Math.abs(a - b) <= tol + 0.005;

  const sorted = [...input].sort((a, b) => a.date.localeCompare(b.date) || a.row - b.row);
  const periodFrom = sorted[0]?.date ?? '';
  const periodTo = sorted[sorted.length - 1]?.date ?? '';
  const lines: ReconLine[] = sorted.map((l, i) => ({
    ...l, id: `${idPrefix}-${String(i + 1).padStart(4, '0')}`, status: 'MATCHED' as LineStatus, match: null, note: '',
  }));

  /* ---------- credits ↔ cash deposits ---------- */
  const usedCash = new Set<string>();
  const branchName = (id: string) => (d.branches.find((b: any) => b.id === id)?.name ?? '').toUpperCase();
  for (const l of lines.filter((x) => x.credit > 0)) {
    const text = `${l.description} ${l.reference}`.toUpperCase();
    const candidates = d.cashUps
      .filter((c: any) => !usedCash.has(c.id) && c.deposited > 0 && sameAmount(c.deposited, l.credit) && days(c.date, l.date) >= 0 && days(c.date, l.date) <= win)
      .map((c: any) => ({ c, score: (text.includes(branchName(c.branchId)) ? 10 : 0) - days(c.date, l.date) }))
      .sort((a: any, b: any) => b.score - a.score);
    const best = candidates[0]?.c;
    if (best) {
      usedCash.add(best.id);
      l.match = { type: 'cashUp', id: best.id };
      const who = d.users.find((u: any) => u.id === best.cashierId)?.name;
      l.note = `Deposit for ${who}, ${best.date}`;
    } else {
      l.status = 'UNRECORDED_CREDIT';
      l.note = 'Money received that does not match any recorded cash deposit.';
    }
  }

  /* ---------- debits ↔ supplier payments ---------- */
  const usedPay = new Set<string>();
  const supplierOf = (p: any) => d.suppliers.find((x: any) => x.id === p.supplierId);
  const payScore = (p: any, l: ReconLine) => {
    const text = `${l.description} ${l.reference}`;
    const inv = normaliseInvoiceNo(p.invoiceNo);
    const textNorm = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const nameHit = words(supplierOf(p)?.name ?? '').some((w) => !['PVT', 'LTD', 'AND', 'THE'].includes(w) && text.toUpperCase().includes(w));
    return (inv.length >= 3 && textNorm.includes(inv) ? 20 : 0) + (nameHit ? 10 : 0) - Math.abs(days(p.paymentDate, l.date));
  };
  const payable = (p: any, l: ReconLine) => sameAmount(p.amount, l.debit) && Math.abs(days(p.paymentDate, l.date)) <= win;

  for (const l of lines.filter((x) => x.debit > 0)) {
    const candidates = d.payments
      .filter((p: any) => !usedPay.has(p.id) && payable(p, l))
      .map((p: any) => ({ p, score: payScore(p, l) + (['PAID', 'RELEASED', 'CLEARED'].includes(p.status) ? 5 : 0) }))
      .sort((a: any, b: any) => b.score - a.score);
    const best = candidates[0]?.p;
    if (best) {
      usedPay.add(best.id);
      l.match = { type: 'payment', id: best.id };
      const sup = supplierOf(best);
      if (best.status === 'HELD' || best.status === 'REJECTED') {
        l.status = 'HELD_PAID';
        l.note = `${sup?.name} ${best.invoiceNo} was ${best.status === 'HELD' ? 'on hold' : 'rejected'} in the system but left the bank.`;
      } else {
        l.note = `${sup?.name}, ${best.invoiceNo}`;
        // Paid to an account that is not the supplier's registered one.
        const acc = String(sup?.bank?.accountNo ?? '').replace(/\D/g, '');
        const runs = digitsRuns(`${l.description} ${l.reference}`);
        if (acc.length >= 4 && runs.length && !runs.some((r) => r.endsWith(acc.slice(-4)) || acc.endsWith(r.slice(-4)))) {
          l.status = 'WRONG_ACCOUNT';
          l.note = `Paid to account ending ${(runs[0] ?? "").slice(-4)}; ${sup?.name}'s account on file ends ${acc.slice(-4)}.`;
        }
      }
      continue;
    }
    // Same amount and invoice/supplier as a payment already matched: paid twice.
    const twin = d.payments.find((p: any) => usedPay.has(p.id) && sameAmount(p.amount, l.debit) && payScore(p, l) + Math.abs(days(p.paymentDate, l.date)) >= 10);
    if (twin) {
      l.status = 'PAID_TWICE';
      l.match = { type: 'payment', id: twin.id };
      l.note = `Second payment of ${supplierOf(twin)?.name} ${twin.invoiceNo}.`;
    } else if (l.debit <= (Number(s.bankChargeMaxLkr) || 0) && /charge|fee|commission|stamp|levy|sms|service/i.test(l.description)) {
      l.status = 'BANK_CHARGE';
      l.note = 'Bank charge';
    } else {
      l.status = 'UNRECORDED_DEBIT';
      l.note = 'Money left the bank with no matching supplier payment in the system.';
    }
  }

  /* ---------- records the bank does not show ---------- */
  // Only records whose money should have reached the bank inside this statement's period.
  const inPeriod = (date: string, slack: number) => date >= periodFrom && days(date, periodTo) >= slack;
  const missingDeposits: MissingRecord[] = d.cashUps
    .filter((c: any) => c.deposited > 0 && !usedCash.has(c.id) && inPeriod(c.date, 1))
    .map((c: any) => ({
      type: 'cashUp', id: c.id, date: c.date, amount: c.deposited,
      label: `${d.users.find((u: any) => u.id === c.cashierId)?.name}, ${branchName(c.branchId).toLowerCase().replace(/^\w/, (x: string) => x.toUpperCase())}`,
    }));
  const missingPayments: MissingRecord[] = d.payments
    .filter((p: any) => ['PAID', 'RELEASED'].includes(p.status) && !usedPay.has(p.id) && inPeriod(p.paymentDate, 0))
    .map((p: any) => ({ type: 'payment', id: p.id, date: p.paymentDate, amount: p.amount, label: `${supplierOf(p)?.name}, ${p.invoiceNo}` }));

  const exceptions = lines.filter((l) => !['MATCHED', 'BANK_CHARGE'].includes(l.status)).length + missingDeposits.length + missingPayments.length;
  return {
    periodFrom, periodTo, lines, missingDeposits, missingPayments,
    totals: {
      credits: lines.reduce((a, l) => a + l.credit, 0),
      debits: lines.reduce((a, l) => a + l.debit, 0),
      matched: lines.filter((l) => l.status === 'MATCHED').length,
      exceptions,
    },
  };
}

/** Alerts for a reconciled statement. Keys include the statement id, so deleting a statement can close them. */
export function reconAlerts(d: Db, st: { id: string; account: string; fileName: string } & ReconResult, uploadedBy: string) {
  const alerts: any[] = [];
  const base = { scenario: 'BANK_RECON', refType: 'bankStatement', refId: st.id };
  const acct = st.account ? ` (${st.account})` : '';
  for (const l of st.lines) {
    const amount = l.debit || l.credit;
    const pay = l.match?.type === 'payment' ? d.payments.find((p: any) => p.id === l.match!.id) : null;
    if (l.status === 'UNRECORDED_DEBIT')
      alerts.push({ ...base, severity: 'high', key: `BANK:${st.id}:${l.id}`, amountAtRisk: amount, subjectUserId: null,
        title: `Rs. ${fmt(amount)} left the bank with no payment record`,
        detail: `${l.date}${acct}: "${l.description}"${l.reference ? ` ref ${l.reference}` : ''}. No supplier payment in the system matches this amount and date.` });
    if (l.status === 'HELD_PAID')
      alerts.push({ ...base, severity: 'high', key: `BANK:${st.id}:${l.id}`, amountAtRisk: amount, subjectUserId: pay?.requestedBy ?? null,
        title: `Held payment left the bank: Rs. ${fmt(amount)}`, detail: `${l.date}${acct}: ${l.note} Find out who released it at the bank.` });
    if (l.status === 'PAID_TWICE')
      alerts.push({ ...base, severity: 'high', key: `BANK:${st.id}:${l.id}`, amountAtRisk: amount, subjectUserId: pay?.requestedBy ?? null,
        title: `Supplier paid twice: Rs. ${fmt(amount)}`, detail: `${l.date}${acct}: ${l.note}` });
    if (l.status === 'WRONG_ACCOUNT')
      alerts.push({ ...base, severity: 'high', key: `BANK:${st.id}:${l.id}`, amountAtRisk: amount, subjectUserId: pay?.requestedBy ?? null,
        title: `Payment went to an account that isn't the supplier's`, detail: `${l.date}${acct}: ${l.note} Rs. ${fmt(amount)}. Possible payment diversion.` });
    if (l.status === 'UNRECORDED_CREDIT')
      alerts.push({ ...base, severity: 'low', key: `BANK:${st.id}:${l.id}`, amountAtRisk: 0, subjectUserId: null,
        title: `Rs. ${fmt(amount)} received with no matching record`, detail: `${l.date}${acct}: "${l.description}". Could be a customer payment on account; check it was recorded.` });
  }
  for (const m of st.missingDeposits) {
    const c = d.cashUps.find((x: any) => x.id === m.id);
    alerts.push({ ...base, severity: 'high', key: `BANK:${st.id}:${m.id}`, amountAtRisk: m.amount, subjectUserId: c?.cashierId ?? null,
      title: `Cash deposit of Rs. ${fmt(m.amount)} not in the bank`,
      detail: `${m.label} recorded depositing Rs. ${fmt(m.amount)} for ${m.date}, but no matching credit appears on the statement within ${d.settings.bank.dateWindowDays} days. Possible teeming and lading or a fake deposit slip.` });
  }
  for (const m of st.missingPayments) {
    const p = d.payments.find((x: any) => x.id === m.id);
    alerts.push({ ...base, severity: 'medium', key: `BANK:${st.id}:${m.id}`, amountAtRisk: 0, subjectUserId: p?.requestedBy ?? null,
      title: `Payment marked paid but not on the statement`, detail: `${m.label}, Rs. ${fmt(m.amount)} on ${m.date}. Check whether it was paid from another account.` });
  }
  void uploadedBy;
  return alerts;
}

/* ---------------------------- sample file ---------------------------- */

/** A realistic statement for 1-7 Dec built from the demo data, with five planted problems. */
export function sampleStatementCsv(d: Db): string {
  type Row = [string, string, string, number, number];
  const rows: Row[] = [];
  const add = (date: string, desc: string, ref: string, debit: number, credit: number) => rows.push([date, desc, ref, debit, credit]);
  const next = (date: string) => new Date(Date.parse(date) + DAY).toISOString().slice(0, 10);
  const branch = (id: string) => (d.branches.find((b: any) => b.id === id)?.name ?? '').toUpperCase();

  // Cash deposits the day after each cash-up; one (Kandy, 4 Dec) is missing.
  for (const c of d.cashUps.filter((c: any) => c.date >= '2026-12-01' && c.date <= '2026-12-06')) {
    if (c.cashierId === 'U011' && c.date === '2026-12-04') continue;
    add(next(c.date), `CASH DEPOSIT ${branch(c.branchId)} BR`, `DEP${c.id.replace(/\D/g, '')}`, 0, c.deposited);
  }
  // Supplier payments as they left the bank.
  const pay = (inv: string, sup: string) => d.payments.find((p: any) => p.invoiceNo === inv && p.supplierId === sup);
  const name = (id: string) => (d.suppliers.find((s: any) => s.id === id)?.name ?? '').toUpperCase();
  const acc = (id: string) => String(d.suppliers.find((s: any) => s.id === id)?.bank?.accountNo ?? '').replace(/\s/g, '');
  const p1 = pay('INV-1001', 'S01'), p2 = pay('INV-2001', 'S02'), p3 = pay('PMC-0883', 'S03');
  if (p1) add('2026-12-01', `SLIPS TRF ${name('S01')} ${acc('S01')}`, p1.invoiceNo, p1.amount, 0);
  if (p2) add('2026-12-02', `SWIFT ${name('S02')}`, p2.invoiceNo, p2.amount, 0);
  if (p1) add('2026-12-03', `SLIPS TRF ${name('S01')} ${acc('S01')}`, p1.invoiceNo, p1.amount, 0);      // the held duplicate, paid anyway
  add('2026-12-04', 'ONLINE TRF 0771234567 K RATHNAYAKE', 'IB884120', 185000, 0);                       // no payment record
  if (p3) add('2026-12-06', `SWIFT ${name('S03')} 99001122334`, p3.invoiceNo, p3.amount, 0);           // not the supplier's account
  add('2026-12-02', 'CUSTOMER PAYMENT METRO CAB SERVICES', 'CHQ 552310', 0, 64000);                      // credit with no record
  add('2026-12-05', 'SMS ALERT CHARGES', '', 250, 0);
  add('2026-12-07', 'STAMP DUTY', '', 25, 0);
  rows.sort((a, b) => a[0].localeCompare(b[0]));

  let balance = 4250000;
  const money = (n: number) => (n ? `"${n.toLocaleString('en-US', { minimumFractionDigits: 2 })}"` : '');
  const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const out = [
    'Lanka Auto Spares (Pvt) Ltd - Current Account 1002 7788 9900',
    'Statement period: 01/12/2026 to 07/12/2026',
    '',
    'Txn Date,Value Date,Description,Cheque/Ref No,Debit,Credit,Balance',
  ];
  for (const [date, desc, ref, dr, cr] of rows) {
    balance += cr - dr;
    out.push([dmy(date), dmy(date), `"${desc}"`, ref, money(dr), money(cr), money(balance)].join(','));
  }
  out.push('', `Closing balance,,,,,,${money(balance)}`);
  return out.join('\r\n');
}
