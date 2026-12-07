import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { CountsStore } from '../../core/counts.store';
import { errorMessage } from '../../core/auth.interceptor';
import { Invoice } from '../../core/models';
import { UI } from '../../shared/ui';

@Component({
  selector: 'app-approvals',
  imports: [FormsModule, ...UI],
  templateUrl: './approvals.component.html',
  styleUrl: './approvals.component.scss',
})
export class ApprovalsComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private counts = inject(CountsStore);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  all = signal<Invoice[]>([]);
  notes: Record<string, string> = {};
  busy = signal<string | null>(null);
  errors = signal<Record<string, string>>({});
  limit = computed(() => this.lk.settings()!.discount.approvalLimitPct);

  pending = computed(() => this.all().filter((i) => i.status === 'PENDING_APPROVAL'));
  decided = computed(() =>
    this.all()
      .filter((i) => i.approval)
      .sort((a, b) => b.approval!.at.localeCompare(a.approval!.at))
      .slice(0, 8)
  );

  constructor() {
    this.load();
  }

  load() {
    this.api.invoices().subscribe((r) => this.all.set(r));
  }

  /** Earlier over-limit discounts from the same salesperson to the same customer. */
  history(inv: Invoice) {
    return this.all().filter(
      (x) => x.id !== inv.id && x.salespersonId === inv.salespersonId && x.customer === inv.customer && x.evaluation.needsApproval
    );
  }
  avgRate(inv: Invoice) {
    const mine = this.all().filter((x) => x.salespersonId === inv.salespersonId && x.status !== 'REJECTED');
    const g = mine.reduce((a, x) => a + x.evaluation.gross, 0);
    return g ? Math.round((mine.reduce((a, x) => a + x.discount, 0) / g) * 1000) / 10 : 0;
  }
  ownInvoice(inv: Invoice) {
    return inv.salespersonId === this.auth.user()?.id;
  }

  decide(inv: Invoice, decision: 'APPROVED' | 'REJECTED') {
    const note = (this.notes[inv.id] || '').trim();
    if (decision === 'REJECTED' && !note) {
      this.errors.update((e) => ({ ...e, [inv.id]: 'Add a reason before rejecting. The salesperson will see it.' }));
      return;
    }
    this.errors.update((e) => ({ ...e, [inv.id]: '' }));
    this.busy.set(inv.id);
    this.api.decideInvoice(inv.id, decision, note).subscribe({
      next: (r) => {
        this.busy.set(null);
        this.toast.show(decision === 'APPROVED' ? 'ok' : 'info', decision === 'APPROVED' ? `${r.number} approved` : `${r.number} discount rejected`,
          decision === 'APPROVED' ? 'The invoice can now be completed. The alert stays open for investigation.' : 'The salesperson must re-issue the invoice within policy.');
        this.load();
        this.counts.refresh();
      },
      error: (e) => {
        this.busy.set(null);
        this.errors.update((x) => ({ ...x, [inv.id]: errorMessage(e) }));
      },
    });
  }
}
