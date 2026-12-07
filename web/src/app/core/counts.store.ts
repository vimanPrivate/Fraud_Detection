import { Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';

/** Badge counts for the navigation (open alerts, held invoices). */
@Injectable({ providedIn: 'root' })
export class CountsStore {
  private api = inject(ApiService);
  readonly openAlerts = signal(0);
  readonly highAlerts = signal(0);
  readonly pendingApprovals = signal(0);

  refresh() {
    this.api.dashboard().subscribe({
      next: (d) => {
        this.openAlerts.set(d.totals.openAlerts);
        this.highAlerts.set(d.totals.highAlerts);
        this.pendingApprovals.set(d.totals.pendingApprovals);
      },
      error: () => {},
    });
  }
}
