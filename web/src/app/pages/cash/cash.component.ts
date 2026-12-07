import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { errorMessage } from '../../core/auth.interceptor';
import { CashUp, Risk } from '../../core/models';
import { UI } from '../../shared/ui';

type Field = 'openingFloat' | 'recordedSales' | 'creditSales' | 'cardPayments' | 'qrPayments' | 'cashExpenses' | 'cashRefunds' | 'cashHeldOnSite' | 'deposited';

@Component({
  selector: 'app-cash',
  imports: [FormsModule, DecimalPipe, ...UI],
  templateUrl: './cash.component.html',
  styleUrl: './cash.component.scss',
})
export class CashComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  rows = signal<CashUp[]>([]);
  selected = signal<CashUp | null>(null);
  drawer = signal(false);
  saving = signal(false);
  formError = signal('');
  rules = computed(() => this.lk.settings()!.cash);
  isCashier = this.auth.hasRole('cashier');
  cashiers = computed(() => this.lk.users().filter((u) => u.role === 'cashier'));

  lines: { key: Field; label: string; sign: 1 | -1 }[] = [
    { key: 'openingFloat', label: 'Opening cash float', sign: 1 },
    { key: 'recordedSales', label: 'Daily recorded sales', sign: 1 },
    { key: 'creditSales', label: 'Credit sales', sign: -1 },
    { key: 'cardPayments', label: 'Card payments', sign: -1 },
    { key: 'qrPayments', label: 'LANKAQR payments', sign: -1 },
    { key: 'cashExpenses', label: 'Approved cash expenses', sign: -1 },
    { key: 'cashRefunds', label: 'Cash refunds paid', sign: -1 },
    { key: 'cashHeldOnSite', label: 'Cash kept in the safe (closing float)', sign: -1 },
  ];

  form: Record<Field, number> & { date: string; cashierId: string; note: string } = this.blank();
  draft = signal(this.blank());

  days = computed(() => [...new Set(this.rows().map((r) => r.date))].sort().slice(-7));
  people = computed(() => {
    const ids = [...new Set(this.rows().map((r) => r.cashierId))];
    return ids.map((id) => this.lk.user(id)!).filter(Boolean);
  });
  stats = computed(() => {
    const r = this.rows();
    const short = r.filter((x) => x.evaluation.variance > this.rules().toleranceLkr);
    return {
      count: r.length,
      expected: r.reduce((a, x) => a + x.evaluation.expected, 0),
      short: short.reduce((a, x) => a + x.evaluation.variance, 0),
      shortDays: short.length,
    };
  });

  preview = computed(() => {
    const f = this.draft();
    const expected = this.lines.reduce((a, l) => a + l.sign * (Number(f[l.key]) || 0), 0);
    const variance = expected - (Number(f.deposited) || 0);
    const r = this.rules();
    const risk: Risk = variance > r.highVarianceLkr ? 'high' : variance > r.toleranceLkr ? 'medium' : variance < -r.toleranceLkr ? 'low' : 'ok';
    return { expected, variance, risk };
  });

  constructor() {
    this.load();
  }

  private blank() {
    return {
      date: new Date().toISOString().slice(0, 10), cashierId: '', note: '',
      openingFloat: 25000, recordedSales: 0, creditSales: 0, cardPayments: 0, qrPayments: 0,
      cashExpenses: 0, cashRefunds: 0, cashHeldOnSite: 25000, deposited: 0,
    };
  }

  load() {
    this.api.cashUps().subscribe((r) => {
      this.rows.set(r);
      const worst = [...r].sort((a, b) => b.evaluation.variance - a.evaluation.variance)[0];
      if (!this.selected() && worst) this.selected.set(worst);
    });
  }

  cell(cashierId: string, date: string) {
    return this.rows().find((r) => r.cashierId === cashierId && r.date === date);
  }
  short(d: string) {
    return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  value(c: CashUp, k: Field) { return c[k]; }

  sync() { this.draft.set({ ...this.form }); }

  submit() {
    this.formError.set('');
    if (!this.isCashier && !this.form.cashierId) return this.formError.set('Choose the cashier.');
    if (!(this.form.recordedSales > 0)) return this.formError.set('Enter the day\'s recorded sales.');
    this.saving.set(true);
    this.api.createCashUp(this.form as unknown as Partial<CashUp>).subscribe({
      next: ({ record }) => {
        this.saving.set(false);
        this.drawer.set(false);
        const v = record.evaluation.variance;
        if (record.evaluation.risk === 'ok') this.toast.show('ok', 'Day closed', 'Cash deposited matches the expected amount.');
        else if (v > 0) this.toast.show(record.evaluation.risk === 'high' ? 'high' : 'medium', `Rs. ${v.toLocaleString()} short`, 'The shortfall has been flagged for the branch manager.');
        else this.toast.show('info', `Rs. ${(-v).toLocaleString()} over`, 'A surplus usually means a sale was not recorded.');
        this.form = this.blank();
        this.sync();
        this.selected.set(record);
        this.load();
      },
      error: (e) => { this.saving.set(false); this.formError.set(errorMessage(e)); },
    });
  }
}
