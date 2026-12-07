import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AREAS, Area, Dashboard, SCENARIO_LABEL, SCENARIO_NO, SCENARIO_PATH, Scenario } from '../../core/models';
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

  areas = AREAS;
  label = (s: Scenario) => SCENARIO_LABEL[s];
  no = (s: Scenario) => SCENARIO_NO[s];
  path = (s: Scenario) => SCENARIO_PATH[s];
  color = (a: Area) => `var(--a-${a.toLowerCase()})`;

  constructor() {
    this.api.dashboard().subscribe({ next: (d) => this.d.set(d), error: (e) => this.error.set(errorMessage(e)) });
  }

  share(a: Area) {
    const d = this.d();
    return d && d.totals.exposure ? (d.areas[a].exposure / d.totals.exposure) * 100 : 0;
  }
}
