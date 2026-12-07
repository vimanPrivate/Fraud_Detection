import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { CountsStore } from '../../core/counts.store';
import { errorMessage } from '../../core/auth.interceptor';
import { HoldReason, Payment, Risk, SupplierDetail } from '../../core/models';
import { UI } from '../../shared/ui';

const REASON_TEXT: Record<HoldReason['code'], string> = {
  DUPLICATE: 'Duplicate',
  SAME_INVOICE_NO: 'Invoice no. reused',
  POSSIBLE_DUPLICATE: 'Looks like a duplicate',
  BANK_CHANGE: 'Bank account changed',
};

@Component({
  selector: 'app-payments',
  imports: [FormsModule, RouterLink, ...UI],
  templateUrl: './payments.component.html',
  styleUrl: './payments.component.scss',
})
export class PaymentsComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private counts = inject(CountsStore);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  payments = signal<Payment[]>([]);
  suppliers = signal<SupplierDetail[]>([]);
  tab = signal<'payments' | 'banks'>('payments');
  filter = signal<'all' | 'held'>('all');
  drawer = signal<'pay' | 'bank' | 'verify' | null>(null);
  target = signal<SupplierDetail | null>(null);
  saving = signal(false);
  formError = signal('');
  preview = signal<{ reasons: HoldReason[]; risk: Risk } | null>(null);

  canRequest = this.auth.hasRole('admin', 'manager', 'accounts');
  canChangeBank = this.auth.hasRole('admin', 'accounts');
  canVerify = this.auth.hasRole('admin', 'manager');
  rules = computed(() => this.lk.settings()!.payments);
  reasonText = (c: HoldReason['code']) => REASON_TEXT[c];
  methods = ['Phone call to the registered number', 'Visit to the registered office', 'Letter to the registered address'];

  today = new Date().toISOString().slice(0, 10);
  pay = { supplierId: '', invoiceNo: '', invoiceDate: this.today, amount: 0, paymentDate: this.today };
  bank = { bankName: '', accountNo: '', requestChannel: 'Email' };
  verify = { method: '', note: '', confirmed: false };
  private timer: ReturnType<typeof setTimeout> | undefined;

  visible = computed(() => this.payments().filter((p) => this.filter() === 'all' || p.status === 'HELD'));
  stats = computed(() => {
    const p = this.payments();
    const held = p.filter((x) => x.status === 'HELD');
    return {
      requests: p.length,
      held: held.length,
      heldValue: held.reduce((a, x) => a + x.amount, 0),
      unverified: this.suppliers().filter((s) => !s.bank.verified).length,
    };
  });

  constructor() {
    this.load();
  }

  load() {
    this.api.payments().subscribe((p) => this.payments.set(p));
    this.api.suppliers().subscribe((s) => this.suppliers.set(s));
  }

  supplier(id: string) {
    return this.suppliers().find((s) => s.id === id);
  }

  schedulePreview() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.pay.supplierId || !this.pay.invoiceNo.trim() || !(this.pay.amount > 0)) return this.preview.set(null);
      this.api.previewPayment(this.pay as unknown as Partial<Payment>).subscribe((p) => this.preview.set(p));
    }, 250);
  }

  openPay() { this.formError.set(''); this.preview.set(null); this.drawer.set('pay'); }
  openBank(s: SupplierDetail) { this.formError.set(''); this.target.set(s); this.bank = { bankName: '', accountNo: '', requestChannel: 'Email' }; this.drawer.set('bank'); }
  openVerify(s: SupplierDetail) { this.formError.set(''); this.target.set(s); this.verify = { method: '', note: '', confirmed: false }; this.drawer.set('verify'); }

  savePayment() {
    this.formError.set('');
    if (!this.pay.supplierId || !this.pay.invoiceNo.trim()) return this.formError.set('Choose the supplier and enter the invoice number.');
    if (!(this.pay.amount > 0)) return this.formError.set('Amount must be above zero.');
    this.saving.set(true);
    this.api.createPayment(this.pay as unknown as Partial<Payment>).subscribe({
      next: ({ record }) => {
        this.saving.set(false);
        this.drawer.set(null);
        if (record.status === 'HELD')
          this.toast.show('high', 'Payment put on hold', [...new Set(record.evaluation.reasons.map((r) => REASON_TEXT[r.code]))].join(', ') + '. A manager must review it.', 7000);
        else this.toast.show('ok', 'Payment cleared', 'No duplicates found and the bank details are verified.');
        this.pay = { ...this.pay, supplierId: '', invoiceNo: '', amount: 0 };
        this.load();
        if (this.auth.isAnalyst) this.counts.refresh();
      },
      error: (e) => { this.saving.set(false); this.formError.set(errorMessage(e)); },
    });
  }

  saveBank() {
    this.formError.set('');
    if (!this.bank.bankName.trim() || !this.bank.accountNo.trim()) return this.formError.set('Enter the bank and the account number.');
    this.saving.set(true);
    this.api.changeBank(this.target()!.id, this.bank).subscribe({
      next: () => {
        this.saving.set(false);
        this.drawer.set(null);
        this.toast.show('medium', 'Bank details changed', 'Payments to this supplier are held until a manager verifies the change with the supplier.', 7000);
        this.load();
      },
      error: (e) => { this.saving.set(false); this.formError.set(errorMessage(e)); },
    });
  }

  saveVerify() {
    this.formError.set('');
    if (!this.verify.method) return this.formError.set('Choose how you contacted the supplier.');
    if (!this.verify.confirmed) return this.formError.set('Tick the box to confirm the supplier confirmed the new account.');
    this.saving.set(true);
    this.api.verifyBank(this.target()!.id, this.verify).subscribe({
      next: ({ released }) => {
        this.saving.set(false);
        this.drawer.set(null);
        this.toast.show('ok', 'Bank account verified', released.length ? `${released.length} held payment${released.length > 1 ? 's' : ''} cleared.` : 'Future payments will not be held.');
        this.load();
        this.counts.refresh();
      },
      error: (e) => { this.saving.set(false); this.formError.set(errorMessage(e)); },
    });
  }
}
