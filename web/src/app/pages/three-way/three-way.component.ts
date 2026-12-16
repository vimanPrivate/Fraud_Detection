import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { errorMessage } from '../../data/api-error';
import { OrderStatus, Receipt, SupplierInvoice, ThreeWayEvaluation } from '../../core/models';
import { UI } from '../../shared/ui';

@Component({
  selector: 'app-three-way',
  imports: [FormsModule, ...UI],
  templateUrl: './three-way.component.html',
  styleUrl: './three-way.component.scss',
})
export class ThreeWayComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  orders = signal<OrderStatus[]>([]);
  invoices = signal<SupplierInvoice[]>([]);
  receipts = signal<Receipt[]>([]);
  tab = signal<'invoices' | 'orders'>('invoices');
  drawer = signal<'grn' | 'invoice' | null>(null);
  saving = signal(false);
  formError = signal('');
  preview = signal<ThreeWayEvaluation | null>(null);

  canReceive = this.auth.hasRole('admin', 'manager', 'storekeeper');
  canInvoice = this.auth.hasRole('admin', 'manager', 'accounts');
  tolerance = computed(() => this.lk.settings()!.threeWay.priceTolerancePct);

  grn = { purchaseId: '', receivedQty: 0, date: new Date().toISOString().slice(0, 10), note: '' };
  inv = { purchaseId: '', invoiceNo: '', invoiceDate: new Date().toISOString().slice(0, 10), invoicedQty: 0, unitPrice: 0 };

  stats = computed(() => {
    const inv = this.invoices();
    const blocked = inv.filter((i) => i.status === 'BLOCKED');
    return {
      checked: inv.length,
      blocked: blocked.length,
      waiting: inv.filter((i) => i.status === 'PENDING_APPROVAL').length,
      stopped: blocked.reduce((a, i) => a + i.evaluation.overpayment, 0),
      awaiting: this.orders().filter((o) => o.receivedQty < o.qty).length,
    };
  });

  selectedOrder = computed(() => this.orders().find((o) => o.id === this.invPo()));
  private invPo = signal('');

  constructor() {
    this.load();
  }

  load() {
    this.api.threeWay().subscribe((r) => {
      this.orders.set(r.orders);
      this.invoices.set(r.invoices);
      this.receipts.set(r.receipts);
    });
  }

  order(id: string) {
    return this.orders().find((o) => o.id === id);
  }

  pickInvoicePo() {
    this.invPo.set(this.inv.purchaseId);
    const o = this.order(this.inv.purchaseId);
    if (o && !this.inv.unitPrice) this.inv.unitPrice = o.unitPrice;
    this.refreshPreview();
  }

  refreshPreview() {
    if (!this.inv.purchaseId || !(this.inv.invoicedQty > 0) || !(this.inv.unitPrice > 0)) {
      this.preview.set(null);
      return;
    }
    this.api.previewSupplierInvoice(this.inv as unknown as Partial<SupplierInvoice>).subscribe((p) => this.preview.set(p));
  }

  open(which: 'grn' | 'invoice') {
    this.formError.set('');
    this.drawer.set(which);
  }

  saveGrn() {
    this.formError.set('');
    if (!this.grn.purchaseId || !(this.grn.receivedQty > 0)) return this.formError.set('Choose the purchase order and enter the quantity that arrived.');
    this.saving.set(true);
    this.api.createReceipt(this.grn).subscribe({
      next: ({ record }) => {
        this.saving.set(false);
        this.drawer.set(null);
        this.toast.show('ok', 'Goods received note saved', `${record.receivedQty} units recorded against ${record.purchaseId}.`);
        this.grn = { ...this.grn, purchaseId: '', receivedQty: 0, note: '' };
        this.load();
      },
      error: (e) => { this.saving.set(false); this.formError.set(errorMessage(e)); },
    });
  }

  saveInvoice() {
    this.formError.set('');
    if (!this.inv.purchaseId || !this.inv.invoiceNo.trim()) return this.formError.set('Choose the purchase order and enter the supplier invoice number.');
    if (!(this.inv.invoicedQty > 0) || !(this.inv.unitPrice > 0)) return this.formError.set('Quantity and unit price must be above zero.');
    this.saving.set(true);
    this.api.createSupplierInvoice(this.inv as unknown as Partial<SupplierInvoice>).subscribe({
      next: ({ record }) => {
        this.saving.set(false);
        this.drawer.set(null);
        if (record.status === 'MATCHED') this.toast.show('ok', `${record.invoiceNo} matched`, 'Order, goods received and invoice agree. Cleared for payment.');
        else if (record.status === 'PENDING_APPROVAL') this.toast.show('info', `${record.invoiceNo} matched, waiting for approval`, 'A branch manager must approve it before it is paid.', 7000);
        else this.toast.show('high', `${record.invoiceNo} blocked`, `Does not match what was ordered and received. Potential overpayment Rs. ${record.evaluation.overpayment.toLocaleString()}.`, 7000);
        this.inv = { ...this.inv, purchaseId: '', invoiceNo: '', invoicedQty: 0, unitPrice: 0 };
        this.preview.set(null);
        this.load();
      },
      error: (e) => { this.saving.set(false); this.formError.set(errorMessage(e)); },
    });
  }

  pct(n: number, of: number) {
    return of ? Math.min(100, (n / of) * 100) : 0;
  }
}
