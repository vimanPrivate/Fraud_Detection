import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { errorMessage } from '../../core/auth.interceptor';
import { Purchase, Quotation, Risk, SupplierRisk } from '../../core/models';
import { UI } from '../../shared/ui';

@Component({
  selector: 'app-procurement',
  imports: [FormsModule, ...UI],
  templateUrl: './procurement.component.html',
  styleUrl: './procurement.component.scss',
})
export class ProcurementComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  rows = signal<Purchase[]>([]);
  suppliers = signal<SupplierRisk[]>([]);
  onlyFlagged = signal(false);
  query = signal('');
  saving = signal(false);
  showForm = signal(false);
  showQuotes = signal(false);
  quoteError = signal('');
  quote = { date: new Date().toISOString().slice(0, 10), partId: '', qty: 1, selectedSupplierId: '', reason: '',
    quotes: [{ supplierId: '', unitPrice: 0 }, { supplierId: '', unitPrice: 0 }, { supplierId: '', unitPrice: 0 }] };
  quoteDraft = signal(this.quote);
  quoteCheck = computed(() => {
    const q = this.quoteDraft();
    const valid = q.quotes.filter((x) => x.supplierId && Number(x.unitPrice) > 0);
    if (valid.length < 2 || !q.selectedSupplierId) return null;
    const cheapest = valid.reduce((a, b) => (Number(b.unitPrice) < Number(a.unitPrice) ? b : a));
    const chosen = valid.find((x) => x.supplierId === q.selectedSupplierId);
    if (!chosen) return null;
    return { cheapest, extra: (Number(chosen.unitPrice) - Number(cheapest.unitPrice)) * (Number(q.qty) || 0) };
  });
  formError = signal('');

  canCreate = this.auth.hasRole('admin', 'manager', 'procurement');
  rules = computed(() => this.lk.settings()!.procurement);

  form = { date: new Date().toISOString().slice(0, 10), partId: '', supplierId: '', qty: 1, unitPrice: 0 };
  // signal mirror of the form so the preview recomputes
  draft = signal({ ...this.form });

  visible = computed(() => {
    const q = this.query().toLowerCase();
    return this.rows().filter(
      (r) =>
        (!this.onlyFlagged() || r.evaluation.risk !== 'ok') &&
        (!q || this.lk.partName(r.partId).toLowerCase().includes(q) || this.lk.supplierName(r.supplierId).toLowerCase().includes(q) || r.id.toLowerCase().includes(q))
    );
  });

  stats = computed(() => {
    const r = this.rows();
    const flagged = r.filter((x) => x.evaluation.risk !== 'ok');
    return {
      spend: r.reduce((a, x) => a + x.total, 0),
      flagged: flagged.length,
      overpaid: flagged.reduce((a, x) => a + x.evaluation.overpayment, 0),
    };
  });

  preview = computed(() => {
    const f = this.draft();
    const part = this.lk.part(f.partId);
    if (!part || !f.unitPrice) return null;
    const variancePct = ((f.unitPrice - part.normalPrice) / part.normalPrice) * 100;
    const overpayment = Math.max(0, f.unitPrice - part.normalPrice) * (f.qty || 0);
    const r = this.rules();
    const risk: Risk = variancePct > r.highVariancePct ? 'high' : variancePct > r.warnVariancePct ? 'medium' : 'ok';
    return { normal: part.normalPrice, variancePct: Math.round(variancePct * 10) / 10, overpayment, risk };
  });

  constructor() {
    this.load();
  }

  load() {
    this.api.purchases().subscribe((r) => this.rows.set(r));
    if (this.auth.isAnalyst) this.api.supplierRisk().subscribe((s) => this.suppliers.set(s.sort((a, b) => b.overpayment - a.overpayment)));
  }

  sync() {
    this.draft.set({ ...this.form, qty: Number(this.form.qty), unitPrice: Number(this.form.unitPrice) });
  }

  pickPart() {
    const p = this.lk.part(this.form.partId);
    if (p && !this.form.unitPrice) this.form.unitPrice = p.normalPrice;
    this.sync();
  }

  syncQuote() { this.quoteDraft.set({ ...this.quote, quotes: this.quote.quotes.map((q) => ({ ...q })) }); }

  saveQuote() {
    this.quoteError.set('');
    this.saving.set(true);
    this.api.createQuotation(this.quote as unknown as Partial<Quotation>).subscribe({
      next: () => {
        this.saving.set(false);
        this.showQuotes.set(false);
        this.toast.show('ok', 'Quotations recorded', 'They are kept with your purchase history.');
        this.quote = { ...this.quote, partId: '', qty: 1, selectedSupplierId: '', reason: '', quotes: this.quote.quotes.map(() => ({ supplierId: '', unitPrice: 0 })) };
        this.syncQuote();
      },
      error: (e) => { this.saving.set(false); this.quoteError.set(errorMessage(e)); },
    });
  }

  barWidth(v: number) {
    return Math.min(100, (Math.max(0, v) / 60) * 100);
  }

  submit() {
    this.formError.set('');
    if (!this.form.partId || !this.form.supplierId) return this.formError.set('Choose a part and a supplier.');
    if (!(this.form.qty > 0) || !(this.form.unitPrice > 0)) return this.formError.set('Quantity and unit price must be above zero.');
    this.saving.set(true);
    this.api.createPurchase(this.form).subscribe({
      next: ({ record, alerts }) => {
        this.saving.set(false);
        this.showForm.set(false);
        if (record.evaluation.risk === 'ok') {
          this.toast.show('ok', 'Purchase recorded', `${this.lk.partName(record.partId)} is within the normal price range.`);
        } else {
          this.toast.show(record.evaluation.risk === 'high' ? 'high' : 'medium', `Purchase recorded and flagged`,
            `${record.evaluation.variancePct}% above normal price. ${alerts.length} alert${alerts.length === 1 ? '' : 's'} raised.`);
        }
        this.form = { ...this.form, partId: '', supplierId: '', qty: 1, unitPrice: 0 };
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
