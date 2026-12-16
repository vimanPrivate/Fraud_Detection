import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { CountsStore } from '../../core/counts.store';
import { errorMessage } from '../../data/api-error';
import { HoldReason, Invoice, Payment, Refund, RefundCheck, SupplierInvoice, OrderStatus } from '../../core/models';
import { ActivatedRoute } from '@angular/router';
import { REFUND_CHECKS } from '../refunds/refunds.component';
import { UI } from '../../shared/ui';

@Component({
  selector: 'app-approvals',
  imports: [FormsModule, ...UI],
  templateUrl: './approvals.component.html',
  styleUrl: './approvals.component.scss',
})
export class ApprovalsComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private counts = inject(CountsStore);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  private route = inject(ActivatedRoute);
  all = signal<Invoice[]>([]);
  refunds = signal<Refund[]>([]);
  payments = signal<Payment[]>([]);
  tab = signal<'discounts' | 'supplier' | 'refunds' | 'payments'>((this.route.snapshot.queryParamMap.get('tab') as 'refunds') || 'discounts');
  supplierInvoices = signal<SupplierInvoice[]>([]);
  orders = signal<OrderStatus[]>([]);
  confirms: Record<string, boolean> = {};
  rulesApprovals = computed(() => this.lk.settings()!.approvals);
  waitingSupplier = computed(() =>
    this.supplierInvoices()
      .filter((x) => x.status === 'PENDING_APPROVAL' || x.status === 'BLOCKED')
      .sort((a, b) => (a.status === b.status ? b.createdAt.localeCompare(a.createdAt) : a.status === 'BLOCKED' ? -1 : 1))
  );
  overrides: Record<string, boolean> = {};
  refundChecks = REFUND_CHECKS;
  pendingRefunds = computed(() => this.refunds().filter((r) => r.status === 'PENDING_APPROVAL'));
  heldPayments = computed(() => this.payments().filter((p) => p.status === 'HELD'));
  notes: Record<string, string> = {};
  busy = signal<string | null>(null);
  errors = signal<Record<string, string>>({});
  limit = computed(() => this.lk.settings()!.discount.approvalLimitPct);

  pending = computed(() => this.all().filter((i) => i.status === 'PENDING_APPROVAL'));
  decided = computed(() =>
    this.all()
      .filter((i) => i.approval)
      .sort((a, b) => b.approval!.at.localeCompare(a.approval!.at))
      .slice(0, 8)
  );

  constructor() {
    this.load();
  }

  load() {
    this.api.invoices().subscribe((r) => this.all.set(r));
    this.api.refunds().subscribe((r) => this.refunds.set(r));
    this.api.payments().subscribe((r) => this.payments.set(r));
    this.api.threeWay().subscribe((r) => {
      this.supplierInvoices.set(r.invoices);
      this.orders.set(r.orders);
    });
  }

  /** With "same branch only" on, a manager can't decide on another branch's records. */
  otherBranch(branchId: string | null | undefined) {
    const u = this.auth.user();
    return !!this.rulesApprovals()?.sameBranchOnly && u?.role === 'manager' && !!branchId && branchId !== u.branchId;
  }
  order(id: string) { return this.orders().find((o) => o.id === id); }
  partialAmount(si: SupplierInvoice) {
    return Math.min(si.invoicedQty, si.evaluation.payableQty) * Math.min(si.unitPrice, si.evaluation.poPrice);
  }

  decideSupplier(si: SupplierInvoice, decision: 'APPROVED' | 'REJECTED' | 'PARTIAL' | 'OVERRIDE') {
    const note = (this.notes[si.id] || '').trim();
    if (decision === 'REJECTED' && !note) return this.errors.update((e) => ({ ...e, [si.id]: 'Add a reason before rejecting.' }));
    if (decision === 'OVERRIDE' && (!this.confirms[si.id] || note.length < 10))
      return this.errors.update((e) => ({ ...e, [si.id]: 'To pay in full, explain why in the note and tick the box.' }));
    this.errors.update((e) => ({ ...e, [si.id]: '' }));
    this.busy.set(si.id);
    this.api.decideSupplierInvoice(si.id, { decision, note, confirmed: !!this.confirms[si.id] }).subscribe({
      next: (r) => {
        this.busy.set(null);
        const amt = r.approval?.approvedAmount ?? 0;
        const msg: Record<string, [string, string]> = {
          APPROVED: ['ok', `${r.invoiceNo} approved for payment`],
          PARTIALLY_APPROVED: ['ok', `${r.invoiceNo}: received part approved`],
          OVERRIDDEN: ['medium', `${r.invoiceNo} approved in full despite the mismatch`],
          REJECTED: ['info', `${r.invoiceNo} rejected`],
        };
        const [kind, title] = msg[r.status] ?? ['ok', r.invoiceNo];
        this.toast.show(kind as 'ok', title, amt ? `Rs. ${amt.toLocaleString()} can be paid.` : 'Nothing will be paid.');
        this.load();
        this.counts.refresh();
      },
      error: (e) => { this.busy.set(null); this.errors.update((x) => ({ ...x, [si.id]: errorMessage(e) })); },
    });
  }

  refundState(r: Refund, k: RefundCheck) {
    const v = r.evaluation.checks[k];
    return v === null ? 'pending' : v ? 'ok' : 'fail';
  }
  seriousFails(r: Refund) {
    return r.evaluation.failed.filter((k) => k !== 'amountCorrect' && k !== 'independentApproval');
  }
  matched(p: Payment, r: HoldReason) {
    return this.payments().find((x) => x.id === r.matchId);
  }
  bankHold(p: Payment) {
    return p.evaluation.reasons.some((r) => r.code === 'BANK_CHANGE');
  }

  decideRefund(r: Refund, decision: 'APPROVED' | 'REJECTED') {
    const note = (this.notes[r.id] || '').trim();
    if (decision === 'REJECTED' && !note) return this.errors.update((e) => ({ ...e, [r.id]: 'Add a reason before rejecting.' }));
    if (decision === 'APPROVED' && this.seriousFails(r).length && !this.overrides[r.id])
      return this.errors.update((e) => ({ ...e, [r.id]: 'Tick the box to confirm you have checked the failed items.' }));
    this.errors.update((e) => ({ ...e, [r.id]: '' }));
    this.busy.set(r.id);
    this.api.decideRefund(r.id, decision, note, !!this.overrides[r.id]).subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.show(decision === 'APPROVED' ? 'ok' : 'info', `${r.id} ${decision === 'APPROVED' ? 'approved' : 'rejected'}`,
          decision === 'APPROVED' ? 'The customer can be paid.' : 'No money will be paid out.');
        this.load();
        this.counts.refresh();
      },
      error: (e) => { this.busy.set(null); this.errors.update((x) => ({ ...x, [r.id]: errorMessage(e) })); },
    });
  }

  decidePayment(p: Payment, decision: 'RELEASED' | 'REJECTED') {
    const note = (this.notes[p.id] || '').trim();
    if (!note) return this.errors.update((e) => ({ ...e, [p.id]: decision === 'RELEASED' ? 'Explain why this is not a duplicate.' : 'Add a reason.' }));
    this.errors.update((e) => ({ ...e, [p.id]: '' }));
    this.busy.set(p.id);
    this.api.decidePayment(p.id, decision, note).subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.show(decision === 'RELEASED' ? 'ok' : 'info', decision === 'RELEASED' ? `${p.id} released for payment` : `${p.id} rejected`, p.invoiceNo);
        this.load();
        this.counts.refresh();
      },
      error: (e) => { this.busy.set(null); this.errors.update((x) => ({ ...x, [p.id]: errorMessage(e) })); },
    });
  }

  /** Earlier over-limit discounts from the same salesperson to the same customer. */
  history(inv: Invoice) {
    return this.all().filter(
      (x) => x.id !== inv.id && x.salespersonId === inv.salespersonId && x.customer === inv.customer && x.evaluation.needsApproval
    );
  }
  avgRate(inv: Invoice) {
    const mine = this.all().filter((x) => x.salespersonId === inv.salespersonId && x.status !== 'REJECTED');
    const g = mine.reduce((a, x) => a + x.evaluation.gross, 0);
    return g ? Math.round((mine.reduce((a, x) => a + x.discount, 0) / g) * 1000) / 10 : 0;
  }
  ownInvoice(inv: Invoice) {
    return inv.salespersonId === this.auth.user()?.id;
  }

  decide(inv: Invoice, decision: 'APPROVED' | 'REJECTED') {
    const note = (this.notes[inv.id] || '').trim();
    if (decision === 'REJECTED' && !note) {
      this.errors.update((e) => ({ ...e, [inv.id]: 'Add a reason before rejecting. The salesperson will see it.' }));
      return;
    }
    this.errors.update((e) => ({ ...e, [inv.id]: '' }));
    this.busy.set(inv.id);
    this.api.decideInvoice(inv.id, decision, note).subscribe({
      next: (r) => {
        this.busy.set(null);
        this.toast.show(decision === 'APPROVED' ? 'ok' : 'info', decision === 'APPROVED' ? `${r.number} approved` : `${r.number} rejected`,
          decision === 'APPROVED'
            ? inv.approvalReason === 'DISCOUNT' ? 'The invoice can now be completed. The discount alert stays open for investigation.' : 'The invoice can now be completed.'
            : inv.approvalReason === 'DISCOUNT' ? 'The salesperson must re-issue the invoice within policy.' : 'The invoice will not be completed.');
        this.load();
        this.counts.refresh();
      },
      error: (e) => {
        this.busy.set(null);
        this.errors.update((x) => ({ ...x, [inv.id]: errorMessage(e) }));
      },
    });
  }
}
