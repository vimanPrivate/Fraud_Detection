import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { Dashboard, SCENARIO_LABEL, Scenario } from '../../core/models';
import { GaugeComponent } from '../../shared/gauge.component';
import { TrendChartComponent } from '../../shared/trend-chart.component';
import { UI } from '../../shared/ui';
import { errorMessage } from '../../core/auth.interceptor';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, GaugeComponent, TrendChartComponent, ...UI],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
})
export class DashboardComponent {
  private api = inject(ApiService);
  d = signal<Dashboard | null>(null);
  error = signal('');

  scenarios: { key: Scenario; path: string; icon: string; rule: string }[] = [
    { key: 'PROCUREMENT', path: '/procurement', icon: 'truck', rule: 'Purchase price vs normal price' },
    { key: 'INVENTORY', path: '/inventory', icon: 'warehouse', rule: 'Expected stock vs physical count' },
    { key: 'DISCOUNT', path: '/sales', icon: 'receipt', rule: 'Discount rate vs approval limit' },
  ];
  label = (s: Scenario) => SCENARIO_LABEL[s];

  constructor() {
    this.api.dashboard().subscribe({ next: (d) => this.d.set(d), error: (e) => this.error.set(errorMessage(e)) });
  }

  share(s: Scenario) {
    const d = this.d();
    return d && d.totals.exposure ? (d.scenarios[s].exposure / d.totals.exposure) * 100 : 0;
  }

  link(refType: string) {
    return { purchase: '/procurement', supplier: '/procurement', stockCount: '/inventory', invoice: '/sales', customer: '/sales', employee: '/sales' }[refType] ?? '/alerts';
  }
}
