import { Component, computed, inject, signal } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { LookupStore } from '../../core/lookup.store';
import { CollusionRow, Quotation } from '../../core/models';
import { UI } from '../../shared/ui';

@Component({
  selector: 'app-collusion',
  imports: [...UI],
  templateUrl: './collusion.component.html',
  styleUrl: './collusion.component.scss',
})
export class CollusionComponent {
  private api = inject(ApiService);
  lk = inject(LookupStore);

  buyers = signal<CollusionRow[]>([]);
  quotations = signal<Quotation[]>([]);
  rules = computed(() => this.lk.settings()!.collusion);

  constructor() {
    this.api.collusion().subscribe((r) => {
      this.buyers.set(r.buyers);
      this.quotations.set(r.quotations);
    });
  }

  cheapest(q: Quotation) { return Math.min(...q.quotes.map((x) => x.unitPrice)); }
  chosen(q: Quotation) { return q.quotes.find((x) => x.supplierId === q.selectedSupplierId)?.unitPrice ?? 0; }
  extra(q: Quotation) { return (this.chosen(q) - this.cheapest(q)) * q.qty; }
  sorted(q: Quotation) { return [...q.quotes].sort((a, b) => a.unitPrice - b.unitPrice); }

  indicators(b: CollusionRow) {
    const r = this.rules();
    return [
      { label: 'Supplier concentration', value: `${b.topSharePct}% of orders to ${b.topSupplier}`, bad: b.topSharePct >= r.concentrationPct },
      { label: 'Price against other suppliers', value: b.premiumPct > 0 ? `${b.premiumPct}% higher for the same parts` : `${b.premiumPct}%, not higher`, bad: b.premiumPct >= r.premiumPct },
      { label: 'Quotations', value: b.quotations ? `${b.bypassed} of ${b.quotations} went to a more expensive supplier` : 'None recorded', bad: b.bypassed > 0 },
      { label: 'Approval history', value: `${b.selfApproved} of ${b.topOrders} orders to ${b.topSupplier} approved by the buyer`, bad: b.selfApproved > 0 },
      { label: 'Conflict of interest', value: b.conflict ? 'Buyer\'s phone number matches the supplier contact' : 'No shared contact details found', bad: b.conflict },
    ];
  }
}
