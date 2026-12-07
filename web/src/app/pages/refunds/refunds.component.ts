import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { errorMessage } from '../../core/auth.interceptor';
import { Refund, RefundCheck, RefundEvaluation, RefundPattern } from '../../core/models';
import { UI } from '../../shared/ui';

export const REFUND_CHECKS: { key: RefundCheck; label: string; fail: string }[] = [
  { key: 'invoiceExists', label: 'Invoice', fail: 'Original invoice not found' },
  { key: 'customerMatches', label: 'Customer', fail: 'Customer is not the one on the invoice' },
  { key: 'itemPurchased', label: 'Item', fail: 'Part or quantity not on the invoice' },
  { key: 'returnedToStock', label: 'Returned', fail: 'No warehouse return note for this part' },
  { key: 'amountCorrect', label: 'Amount', fail: 'More than the customer paid' },
  { key: 'independentApproval', label: 'Approval', fail: 'Approved by the person who processed it' },
];

@Component({
  selector: 'app-refunds',
  imports: [FormsModule, RouterLink, ...UI],
  templateUrl: './refunds.component.html',
  styleUrl: './refunds.component.scss',
})
export class RefundsComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  rows = signal<Refund[]>([]);
  patterns = signal<RefundPattern[]>([]);
  drawer = signal(false);
  saving = signal(false);
  formError = signal('');
  preview = signal<RefundEvaluation | null>(null);
  checks = REFUND_CHECKS;
  rules = computed(() => this.lk.settings()!.refunds);
  maxRate = computed(() => Math.max(20, ...this.patterns().map((p) => p.refundRatePct)));

  form = { date: new Date().toISOString().slice(0, 10), invoiceNumber: '', customer: '', partId: '', qty: 1, amount: 0, returnNoteNo: '', reason: '' };
  private timer: ReturnType<typeof setTimeout> | undefined;

  stats = computed(() => {
    const r = this.rows().filter((x) => x.status !== 'REJECTED');
    return {
      count: this.rows().length,
      value: r.reduce((a, x) => a + x.amount, 0),
      failing: this.rows().filter((x) => x.evaluation.failed.length).length,
      pending: this.rows().filter((x) => x.status === 'PENDING_APPROVAL').length,
    };
  });

  constructor() {
    this.load();
  }

  load() {
    this.api.refunds().subscribe((r) => this.rows.set(r));
    if (this.auth.isAnalyst) this.api.refundPatterns().subscribe((p) => this.patterns.set(p.employees));
  }

  state(r: Refund | { evaluation: RefundEvaluation }, k: RefundCheck): 'ok' | 'fail' | 'pending' {
    const v = r.evaluation.checks[k];
    return v === null ? 'pending' : v ? 'ok' : 'fail';
  }
  failText(k: RefundCheck) { return this.checks.find((c) => c.key === k)!.fail; }
  w(v: number) { return Math.min(100, (v / this.maxRate()) * 100); }

  schedulePreview() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.form.invoiceNumber.trim() || !this.form.partId) return this.preview.set(null);
      this.api.previewRefund(this.form as unknown as Partial<Refund>).subscribe((p) => this.preview.set(p));
    }, 250);
  }

  submit() {
    this.formError.set('');
    if (!this.form.invoiceNumber.trim() || !this.form.customer.trim() || !this.form.partId) return this.formError.set('Enter the original invoice, the customer and the part.');
    if (!(this.form.qty > 0) || !(this.form.amount > 0)) return this.formError.set('Quantity and amount must be above zero.');
    this.saving.set(true);
    this.api.createRefund(this.form as unknown as Partial<Refund>).subscribe({
      next: ({ record }) => {
        this.saving.set(false);
        this.drawer.set(false);
        if (record.evaluation.failed.length)
          this.toast.show('high', `${record.id} sent for approval with problems`, record.evaluation.failed.map((k) => this.failText(k)).join('. ') + '.', 8000);
        else this.toast.show('ok', `${record.id} sent for approval`, 'All checks passed. A manager must approve it before money is paid out.');
        this.form = { ...this.form, invoiceNumber: '', customer: '', partId: '', qty: 1, amount: 0, returnNoteNo: '', reason: '' };
        this.preview.set(null);
        this.load();
      },
      error: (e) => { this.saving.set(false); this.formError.set(errorMessage(e)); },
    });
  }
}
