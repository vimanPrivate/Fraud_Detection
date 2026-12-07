import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { CountsStore } from '../../core/counts.store';
import { errorMessage } from '../../core/auth.interceptor';
import { AlertStatus, FraudAlert, SCENARIO_LABEL, Scenario } from '../../core/models';
import { UI } from '../../shared/ui';

@Component({
  selector: 'app-alerts',
  imports: [FormsModule, ...UI],
  templateUrl: './alerts.component.html',
  styleUrl: './alerts.component.scss',
})
export class AlertsComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private counts = inject(CountsStore);
  lk = inject(LookupStore);

  all = signal<FraudAlert[]>([]);
  scenario = signal<Scenario | ''>('');
  state = signal<'active' | 'closed' | 'all'>('active');
  open = signal<string | null>(null);
  note = '';
  busy = signal(false);

  scenarios: Scenario[] = ['PROCUREMENT', 'INVENTORY', 'DISCOUNT'];
  label = (s: Scenario) => SCENARIO_LABEL[s];

  visible = computed(() => {
    const sev = { high: 0, medium: 1, low: 2 };
    return this.all()
      .filter((a) => !this.scenario() || a.scenario === this.scenario())
      .filter((a) =>
        this.state() === 'all' ? true : this.state() === 'active' ? ['OPEN', 'INVESTIGATING'].includes(a.status) : ['RESOLVED', 'DISMISSED'].includes(a.status)
      )
      .sort((a, b) => sev[a.severity] - sev[b.severity] || b.createdAt.localeCompare(a.createdAt));
  });

  countFor = (s: Scenario) => this.all().filter((a) => a.scenario === s && ['OPEN', 'INVESTIGATING'].includes(a.status)).length;

  constructor() {
    this.load();
  }

  load() {
    this.api.alerts().subscribe((a) => this.all.set(a));
  }

  toggle(id: string) {
    this.open.set(this.open() === id ? null : id);
    this.note = '';
  }

  update(a: FraudAlert, status?: AlertStatus) {
    const note = this.note.trim();
    if (!status && !note) return;
    this.busy.set(true);
    this.api.updateAlert(a.id, { status, note: note || undefined }).subscribe({
      next: (updated) => {
        this.busy.set(false);
        this.all.update((l) => l.map((x) => (x.id === a.id ? updated : x)));
        this.note = '';
        const verb = { OPEN: 'reopened', INVESTIGATING: 'marked as under investigation', RESOLVED: 'resolved', DISMISSED: 'dismissed' };
        this.toast.show('ok', status ? `Alert ${verb[status]}` : 'Note added', a.title);
        this.counts.refresh();
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.show('high', 'Could not update the alert', errorMessage(e));
      },
    });
  }
}
