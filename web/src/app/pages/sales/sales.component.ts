import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { CountsStore } from '../../core/counts.store';
import { errorMessage } from '../../data/api-error';
import { EmployeePattern, Invoice, RepeatCustomer, Risk } from '../../core/models';
import { UI } from '../../shared/ui';

interface Line { partId: string; qty: number; unitPrice: number; }

@Component({
  selector: 'app-sales',
  imports: [FormsModule, RouterLink, DecimalPipe, ...UI],
  templateUrl: './sales.component.html',
  styleUrl: './sales.component.scss',
})
export class SalesComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private counts = inject(CountsStore);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  rows = signal<Invoice[]>([]);
  employees = signal<EmployeePattern[]>([]);
  repeat = signal<RepeatCustomer[]>([]);
  filter = signal<'all' | 'held' | 'over'>('all');
  saving = signal(false);
  showForm = signal(false);
  formError = signal('');

  canCreate = this.auth.hasRole('admin', 'manager', 'sales');
  isSales = this.auth.hasRole('sales');
  rules = computed(() => this.lk.settings()!.discount);
  salespeople = computed(() => this.lk.users().filter((u) => u.role === 'sales'));
  customers = computed(() => [...new Set(this.rows().map((r) => r.customer))].sort());

  form = {
    date: new Date().toISOString().slice(0, 10),
    customer: '',
    salespersonId: '',
    discount: 0,
    discountReason: '',
    exceptionType: '' as '' | 'CLEARANCE' | 'PROMOTION',
    exceptionRef: '',
  };
  lines = signal<Line[]>([{ partId: '', qty: 1, unitPrice: 0 }]);
  discount = signal(0);

  visible = computed(() => {
    const f = this.filter();
    return this.rows().filter((r) =>
      f === 'held' ? r.status === 'PENDING_APPROVAL' : f === 'over' ? r.evaluation.needsApproval : true
    );
  });

  stats = computed(() => {
    const r = this.rows().filter((x) => x.status !== 'REJECTED');
    const gross = r.reduce((a, x) => a + x.evaluation.gross, 0);
    const disc = r.reduce((a, x) => a + x.discount, 0);
    return {
      invoices: this.rows().length,
      discount: disc,
      avgRate: gross ? Math.round((disc / gross) * 1000) / 10 : 0,
      held: this.rows().filter((x) => x.status === 'PENDING_APPROVAL').length,
    };
  });

  preview = computed(() => {
    const gross = this.lines().reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0);
    const discount = Number(this.discount()) || 0;
    const rate = gross ? (discount / gross) * 100 : 0;
    const r = this.rules();
    const discountHold = rate > r.approvalLimitPct;
    const policyHold = !!this.lk.settings()!.approvals?.allSalesInvoices;
    const needsApproval = discountHold || policyHold;
    const risk: Risk = rate > r.highDiscountPct ? 'high' : discountHold ? 'medium' : 'ok';
    // Margin check (scenario 8): each line after its share of the discount, against the category minimum.
    const share = gross ? (gross - discount) / gross : 1;
    const mins = this.lk.settings()!.margin;
    const lowLines = this.lines()
      .filter((l) => l.partId && l.qty > 0 && l.unitPrice > 0)
      .map((l) => {
        const part = this.lk.part(l.partId)!;
        const revenue = l.qty * l.unitPrice * share;
        const profit = revenue - l.qty * part.normalPrice;
        const margin = revenue ? (profit / revenue) * 100 : 0;
        return { name: part.name, profit: Math.round(profit), margin: Math.round(margin * 10) / 10, min: mins[part.category] ?? mins['default'] };
      })
      .filter((x) => x.margin < x.min);
    return { gross, discount, net: gross - discount, rate: Math.round(rate * 10) / 10, needsApproval, discountHold, policyHold, risk, limitAmount: (gross * r.approvalLimitPct) / 100, lowLines };
  });

  maxRate = computed(() => Math.max(40, ...this.employees().map((e) => e.maxRate)));

  constructor() {
    this.load();
  }

  load() {
    this.api.invoices().subscribe((r) => this.rows.set(r));
    if (this.auth.isAnalyst)
      this.api.salesPatterns().subscribe((p) => {
        this.employees.set(p.employees);
        this.repeat.set(p.repeatCustomers);
      });
  }

  setLine(i: number, patch: Partial<Line>) {
    this.lines.update((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }
  pickPart(i: number, partId: string) {
    const p = this.lk.part(partId);
    this.setLine(i, { partId, unitPrice: p?.sellingPrice ?? 0 });
  }
  addLine() { this.lines.update((ls) => [...ls, { partId: '', qty: 1, unitPrice: 0 }]); }
  removeLine(i: number) { this.lines.update((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : ls)); }

  pct(v: number) { return Math.min(100, (v / this.maxRate()) * 100); }
  barW(v: number) { return Math.min(100, (v / 40) * 100); }

  submit() {
    this.formError.set('');
    const p = this.preview();
    const items = this.lines().map((l) => ({ partId: l.partId, qty: Number(l.qty), unitPrice: Number(l.unitPrice) }));
    if (!this.form.customer.trim()) return this.formError.set('Enter the customer name.');
    if (items.some((i) => !i.partId || !(i.qty > 0) || !(i.unitPrice > 0))) return this.formError.set('Each line needs a part, a quantity and a price.');
    if (p.discount < 0 || p.discount > p.gross) return this.formError.set('Discount must be between zero and the invoice value.');
    if (p.discountHold && !this.form.discountReason.trim()) return this.formError.set('Give a reason for a discount above the limit. The approving manager will see it.');
    if (!this.isSales && !this.form.salespersonId) return this.formError.set('Choose the salesperson.');
    if (this.form.exceptionType && !this.form.exceptionRef.trim()) return this.formError.set('Enter the approval reference for the clearance sale or promotion.');

    this.saving.set(true);
    const { exceptionType, exceptionRef, ...rest } = this.form;
    const priceException = exceptionType ? { type: exceptionType, reference: exceptionRef } : null;
    this.api.createInvoice({ ...rest, discount: p.discount, items, priceException } as Partial<Invoice>).subscribe({
      next: ({ record }) => {
        this.saving.set(false);
        this.showForm.set(false);
        if (record.status === 'PENDING_APPROVAL' && record.approvalReason === 'POLICY')
          this.toast.show('info', `${record.number} sent for approval`, 'Every sales invoice needs branch manager approval before it is completed.', 7000);
        else if (record.status === 'PENDING_APPROVAL')
          this.toast.show('medium', `${record.number} held for approval`, `${record.evaluation.discountRate}% is above the ${this.rules().approvalLimitPct}% limit. A manager must approve it before it can be completed.`, 7000);
        else if (record.evaluation.belowMargin && !record.priceException)
          this.toast.show('medium', `${record.number} completed, margin flagged`, 'One or more lines are below the minimum margin. The finance team has been alerted.', 7000);
        else this.toast.show('ok', `${record.number} completed`, `Discount ${record.evaluation.discountRate}% is within policy.`);
        this.form = { ...this.form, customer: '', discount: 0, discountReason: '', exceptionType: '', exceptionRef: '' };
        this.discount.set(0);
        this.lines.set([{ partId: '', qty: 1, unitPrice: 0 }]);
        this.load();
        if (this.auth.isAnalyst) this.counts.refresh();
      },
      error: (e) => {
        this.saving.set(false);
        this.formError.set(errorMessage(e));
      },
    });
  }
}
