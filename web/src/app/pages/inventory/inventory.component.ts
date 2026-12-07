import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { errorMessage } from '../../core/auth.interceptor';
import { Risk, StockCount, StockReturn } from '../../core/models';
import { UI } from '../../shared/ui';

@Component({
  selector: 'app-inventory',
  imports: [FormsModule, ...UI],
  templateUrl: './inventory.component.html',
})
export class InventoryComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  rows = signal<StockCount[]>([]);
  onlyFlagged = signal(false);
  warehouse = signal('');
  saving = signal(false);
  showForm = signal(false);
  showReturn = signal(false);
  returns = signal<StockReturn[]>([]);
  tab = signal<'counts' | 'returns'>('counts');
  returnError = signal('');
  ret = { date: new Date().toISOString().slice(0, 10), invoiceNumber: '', partId: '', qty: 1, condition: 'Resaleable' };
  formError = signal('');
  canCreate = this.auth.hasRole('admin', 'manager', 'storekeeper');
  rules = computed(() => this.lk.settings()!.inventory);

  form = { date: new Date().toISOString().slice(0, 10), warehouseId: '', partId: '', opening: 0, purchases: 0, sales: 0, actual: 0 };
  draft = signal({ ...this.form });

  visible = computed(() =>
    this.rows().filter(
      (r) => (!this.onlyFlagged() || r.evaluation.risk !== 'ok') && (!this.warehouse() || r.warehouseId === this.warehouse())
    )
  );

  stats = computed(() => {
    const r = this.rows();
    return {
      counts: r.length,
      missing: r.reduce((a, x) => a + Math.max(0, x.evaluation.variance), 0),
      loss: r.reduce((a, x) => a + x.evaluation.loss, 0),
      flagged: r.filter((x) => x.evaluation.risk !== 'ok').length,
    };
  });

  preview = computed(() => {
    const f = this.draft();
    const part = this.lk.part(f.partId);
    const expected = f.opening + f.purchases - f.sales;
    const variance = expected - f.actual;
    const pct = expected ? (variance / expected) * 100 : 0;
    const unitCost = part?.normalPrice ?? 0;
    const r = this.rules();
    let risk: Risk = 'ok';
    if (variance > 0 && pct > r.highVariancePct) risk = 'high';
    else if (variance > 0 && pct > r.tolerancePct) risk = 'medium';
    else if (variance < 0 && Math.abs(pct) > r.tolerancePct) risk = 'low';
    return { expected, variance, pct: Math.round(pct * 10) / 10, unitCost, loss: Math.max(0, variance) * unitCost, risk, part };
  });

  constructor() {
    this.load();
  }

  load() {
    this.api.stockCounts().subscribe((r) => this.rows.set(r));
    this.api.stockReturns().subscribe((r) => this.returns.set(r));
  }

  saveReturn() {
    this.returnError.set('');
    if (!this.ret.invoiceNumber.trim() || !this.ret.partId || !(this.ret.qty > 0)) return this.returnError.set('Enter the invoice number, the part and the quantity received back.');
    this.saving.set(true);
    this.api.createStockReturn(this.ret).subscribe({
      next: ({ record }) => {
        this.saving.set(false);
        this.showReturn.set(false);
        this.toast.show('ok', `Return note ${record.id} issued`, 'Give this number to the person processing the refund.', 8000);
        this.ret = { ...this.ret, invoiceNumber: '', partId: '', qty: 1 };
        this.tab.set('returns');
        this.load();
      },
      error: (e) => { this.saving.set(false); this.returnError.set(errorMessage(e)); },
    });
  }

  sync() {
    const n = (v: unknown) => Number(v) || 0;
    this.draft.set({ ...this.form, opening: n(this.form.opening), purchases: n(this.form.purchases), sales: n(this.form.sales), actual: n(this.form.actual) });
  }

  submit() {
    this.formError.set('');
    if (!this.form.warehouseId || !this.form.partId) return this.formError.set('Choose a warehouse and a part.');
    const nums = [this.form.opening, this.form.purchases, this.form.sales, this.form.actual].map(Number);
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) return this.formError.set('Quantities must be zero or more.');
    this.saving.set(true);
    this.api.createStockCount(this.form).subscribe({
      next: ({ record }) => {
        this.saving.set(false);
        this.showForm.set(false);
        const ev = record.evaluation;
        if (ev.risk === 'ok') this.toast.show('ok', 'Stock count saved', 'The physical count matches the records.');
        else if (ev.variance > 0)
          this.toast.show(ev.risk === 'high' ? 'high' : 'medium', `${ev.variance} units missing`, `Estimated loss Rs. ${ev.loss.toLocaleString()}. An alert was raised.`);
        else this.toast.show('info', `Surplus of ${-ev.variance} units`, 'Likely a recording error. Logged for review.');
        this.form = { ...this.form, partId: '', opening: 0, purchases: 0, sales: 0, actual: 0 };
        this.sync();
        this.load();
      },
      error: (e) => {
        this.saving.set(false);
        this.formError.set(errorMessage(e));
      },
    });
  }
}
