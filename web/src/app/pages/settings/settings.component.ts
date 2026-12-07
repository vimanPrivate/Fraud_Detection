import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { errorMessage } from '../../core/auth.interceptor';
import { AuditEntry, Settings } from '../../core/models';
import { UI } from '../../shared/ui';

interface RuleField { group: keyof Settings; key: string; label: string; hint: string; unit: string; }

@Component({
  selector: 'app-settings',
  imports: [FormsModule, ...UI],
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
  ];

  constructor() {
    this.api.settings().subscribe((s) => this.s.set(structuredClone(s)));
    this.api.audit().subscribe((a) => this.audit.set(a));
  }

  value(f: RuleField) {
    return (this.s()![f.group] as Record<string, number>)[f.key];
  }
  set(f: RuleField, v: number) {
    (this.s()![f.group] as Record<string, number>)[f.key] = Number(v);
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
