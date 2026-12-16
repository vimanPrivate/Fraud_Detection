import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { errorMessage } from '../../data/api-error';
import { AuditEntry, Settings } from '../../core/models';
import { UI } from '../../shared/ui';

interface RuleField { group: keyof Settings; key: string; label: string; hint: string; unit: string; toggle?: boolean; }

@Component({
  selector: 'app-settings',
  imports: [FormsModule, DecimalPipe, ...UI],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
})
export class SettingsComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private lookups = inject(LookupStore);
  auth = inject(AuthService);
  lk = this.lookups;

  s = signal<Settings | null>(null);
  audit = signal<AuditEntry[]>([]);
  saving = signal(false);
  canEdit = this.auth.hasRole('admin');

  approvalFields: RuleField[] = [
    { group: 'approvals', key: 'allSalesInvoices', toggle: true, unit: '', label: 'Every sales invoice needs branch manager approval',
      hint: 'Off: only invoices with a discount above the limit are held. On: every invoice waits for a manager before it is completed.' },
    { group: 'approvals', key: 'supplierInvoices', toggle: true, unit: '', label: 'Supplier invoices need branch manager approval before payment',
      hint: 'Off: invoices that pass the three-way match are cleared for payment straight away. Blocked invoices always wait for a manager.' },
    { group: 'approvals', key: 'sameBranchOnly', toggle: true, unit: '', label: 'Only the manager of the same branch can approve',
      hint: 'Off: any manager can approve. On: a Kandy invoice needs the Kandy branch manager. Administrators can always approve.' },
  ];

  sections: { title: string; text: string; icon: string; fields: RuleField[] }[] = [
    {
      title: 'Supplier pricing', icon: 'truck',
      text: 'Compares what was paid with the part\'s normal price.',
      fields: [
        { group: 'procurement', key: 'warnVariancePct', label: 'Flag for review above', hint: 'Price variance', unit: '%' },
        { group: 'procurement', key: 'highVariancePct', label: 'High risk above', hint: 'Price variance', unit: '%' },
        { group: 'procurement', key: 'zScoreLimit', label: 'Unusual price score', hint: 'Standard deviations from past prices for the part', unit: 'σ' },
        { group: 'procurement', key: 'repeatSupplierCount', label: 'Repeat pattern after', hint: 'Flagged purchases between one buyer and one supplier', unit: 'times' },
      ],
    },
    {
      title: 'Inventory loss', icon: 'warehouse',
      text: 'Compares expected stock with the physical count.',
      fields: [
        { group: 'inventory', key: 'tolerancePct', label: 'Ignore differences up to', hint: 'Counting error allowance', unit: '%' },
        { group: 'inventory', key: 'highVariancePct', label: 'High risk above', hint: 'Shortfall as % of expected stock', unit: '%' },
      ],
    },
    {
      title: 'Sales discounts', icon: 'receipt',
      text: 'Checks discount rates and who gives them.',
      fields: [
        { group: 'discount', key: 'approvalLimitPct', label: 'Manager approval above', hint: 'Invoice is held until approved', unit: '%' },
        { group: 'discount', key: 'highDiscountPct', label: 'High risk above', hint: 'Discount rate', unit: '%' },
        { group: 'discount', key: 'repeatCustomerCount', label: 'Repeat customer after', hint: 'Over-limit invoices to the same customer', unit: 'times' },
        { group: 'discount', key: 'peerOutlierRatio', label: 'Peer outlier at', hint: 'Average rate compared with other salespeople', unit: '×' },
      ],
    },
    {
      title: 'Fake supplier invoices', icon: 'file-check',
      text: 'Three-way match of order, goods received and invoice.',
      fields: [{ group: 'threeWay', key: 'priceTolerancePct', label: 'Price tolerance', hint: 'Invoice price above the order price', unit: '%' }],
    },
    {
      title: 'Duplicate payments and bank changes', icon: 'landmark',
      text: 'Compares payments to the same supplier; holds payments after a bank change.',
      fields: [
        { group: 'payments', key: 'duplicateWindowDays', label: 'Look back', hint: 'Earlier payments compared', unit: 'days' },
        { group: 'payments', key: 'fuzzyMaxDistance', label: 'Near-match distance', hint: 'Characters that may differ in the invoice number', unit: 'chars' },
        { group: 'payments', key: 'bankChangeHoldDays', label: 'Hold after a bank change for', hint: 'Unless verified with the supplier', unit: 'days' },
      ],
    },
    {
      title: 'Cash reconciliation', icon: 'banknote',
      text: 'Expected cash against cash deposited, per cashier and day.',
      fields: [
        { group: 'cash', key: 'toleranceLkr', label: 'Ignore differences up to', hint: 'Rounding and coin errors', unit: 'Rs.' },
        { group: 'cash', key: 'highVarianceLkr', label: 'High risk above', hint: 'Shortage in one day', unit: 'Rs.' },
        { group: 'cash', key: 'repeatShortageCount', label: 'Repeat pattern after', hint: 'Shortages by one cashier in 30 days', unit: 'times' },
      ],
    },
    {
      title: 'Refunds', icon: 'undo-2',
      text: 'Refund value against each person\'s own sales.',
      fields: [
        { group: 'refunds', key: 'maxRefundRatePct', label: 'Normal refund rate up to', hint: 'Doubled for the returns desk', unit: '%' },
        { group: 'refunds', key: 'peerOutlierRatio', label: 'Peer outlier at', hint: 'Compared with other salespeople', unit: '×' },
      ],
    },
    {
      title: 'Minimum margin by category', icon: 'trending-down',
      text: 'Lines below these margins raise an alert unless they are an approved exception.',
      fields: [],
    },
    {
      title: 'Bank reconciliation', icon: 'file-spreadsheet',
      text: 'Matching statement lines to deposits and payments.',
      fields: [
        { group: 'bank', key: 'dateWindowDays', label: 'Match within', hint: 'Days between the record and the bank date', unit: 'days' },
        { group: 'bank', key: 'amountToleranceLkr', label: 'Amount tolerance', hint: 'Difference still treated as a match', unit: 'Rs.' },
        { group: 'bank', key: 'bankChargeMaxLkr', label: 'Treat fees up to', hint: 'As bank charges, not unrecorded payments', unit: 'Rs.' },
      ],
    },
    {
      title: 'Supplier collusion', icon: 'handshake',
      text: 'Concentration of a buyer\'s orders with one supplier.',
      fields: [
        { group: 'collusion', key: 'concentrationPct', label: 'Concentration above', hint: 'Share of a buyer\'s orders', unit: '%' },
        { group: 'collusion', key: 'premiumPct', label: 'Price premium above', hint: 'Against other suppliers, same parts', unit: '%' },
        { group: 'collusion', key: 'minOrders', label: 'Analyse buyers with at least', hint: 'Purchase orders', unit: 'orders' },
      ],
    },
  ];

  storage = signal<{ bytes: number; seededAt: string } | null>(null);
  confirmReset = signal(false);

  quotaMb = signal<number | null>(null);

  loadStorage() {
    this.api.storageInfo().subscribe((i) => this.storage.set(i));
    navigator.storage?.estimate?.().then((e) => this.quotaMb.set(e.quota ? Math.round(e.quota / 1048576) : null)).catch(() => {});
  }

  exportBackup() {
    this.api.exportData().subscribe({
      next: (json) => {
        const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `sentinel-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        this.toast.show('ok', 'Backup downloaded', 'Keep it somewhere safe. Restore it here at any time.');
      },
      error: (e) => this.toast.show('high', 'Backup failed', errorMessage(e)),
    });
  }

  importBackup(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    file.text().then((json) =>
      this.api.importData(json).subscribe({
        next: () => this.afterDataChange('Backup restored', `Data replaced with ${file.name}.`),
        error: (e) => this.toast.show('high', 'Backup not restored', errorMessage(e)),
      })
    );
  }

  resetData() {
    this.api.resetData().subscribe({
      next: () => this.afterDataChange('Demo data restored', 'Everything entered in this browser was replaced with the original demo data.'),
      error: (e) => this.toast.show('high', 'Reset failed', errorMessage(e)),
    });
  }

  /** Users may have changed, so sign in again against the new data. */
  private afterDataChange(title: string, body: string) {
    this.confirmReset.set(false);
    this.lookups.reset();
    this.toast.show('ok', title, body + ' Sign in again.', 7000);
    this.auth.logout();
  }

  constructor() {
    this.loadStorage();
    this.api.settings().subscribe((s) => {
      this.s.set(structuredClone(s));
      const margin = this.sections.find((x) => x.title.startsWith('Minimum margin'))!;
      margin.fields = Object.keys(s.margin).map((k) => ({
        group: 'margin' as keyof Settings, key: k, label: k === 'default' ? 'Other categories' : k, hint: 'Gross margin', unit: '%',
      }));
    });
    this.api.audit().subscribe((a) => this.audit.set(a));
  }

  value(f: RuleField) {
    return (this.s()![f.group] as unknown as Record<string, number | boolean>)[f.key];
  }
  set(f: RuleField, v: number | boolean) {
    (this.s()![f.group] as unknown as Record<string, number | boolean>)[f.key] = f.toggle ? !!v : Number(v);
  }

  save() {
    this.saving.set(true);
    this.api.saveSettings(this.s()!).subscribe({
      next: (s) => {
        this.saving.set(false);
        this.s.set(structuredClone(s));
        this.lookups.load(true);
        this.api.audit().subscribe((a) => this.audit.set(a));
        this.toast.show('ok', 'Rules saved', 'New records are checked against the updated thresholds.');
      },
      error: (e) => {
        this.saving.set(false);
        this.toast.show('high', 'Rules not saved', errorMessage(e));
      },
    });
  }
}
