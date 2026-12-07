import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { CountsStore } from '../../core/counts.store';
import { errorMessage } from '../../core/auth.interceptor';
import { AREAS, AlertStatus, Area, FraudAlert, SCENARIO_LABEL, SCENARIO_NO, SCENARIO_PATH, Scenario, areaOf } from '../../core/models';
import { RouterLink } from '@angular/router';
import { UI } from '../../shared/ui';

@Component({
  selector: 'app-alerts',
  imports: [FormsModule, RouterLink, ...UI],
  templateUrl: './alerts.component.html',
  styleUrl: './alerts.component.scss',
})
export class AlertsComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private counts = inject(CountsStore);
  lk = inject(LookupStore);

  all = signal<FraudAlert[]>([]);
  area = signal<Area | ''>('');
  scenario = signal<Scenario | ''>('');
  state = signal<'active' | 'closed' | 'all'>('active');
  open = signal<string | null>(null);
  note = '';
  busy = signal(false);

  areas = AREAS;
  label = (s: Scenario) => SCENARIO_LABEL[s];
  no = (s: Scenario) => SCENARIO_NO[s];
  path = (s: Scenario) => SCENARIO_PATH[s];
  scenarioOptions = computed(() => (this.area() ? AREAS.find((a) => a.key === this.area())!.scenarios : AREAS.flatMap((a) => a.scenarios)));
  pickArea(a: Area | '') { this.area.set(a); this.scenario.set(''); }

  visible = computed(() => {
    const sev = { high: 0, medium: 1, low: 2 };
    return this.all()
      .filter((a) => !this.area() || areaOf(a.scenario) === this.area())
      .filter((a) => !this.scenario() || a.scenario === this.scenario())
      .filter((a) =>
        this.state() === 'all' ? true : this.state() === 'active' ? ['OPEN', 'INVESTIGATING'].includes(a.status) : ['RESOLVED', 'DISMISSED'].includes(a.status)
      )
      .sort((a, b) => sev[a.severity] - sev[b.severity] || b.createdAt.localeCompare(a.createdAt));
  });

  countFor = (ar: Area) => this.all().filter((a) => areaOf(a.scenario) === ar && ['OPEN', 'INVESTIGATING'].includes(a.status)).length;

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
