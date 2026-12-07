import { Component, computed, input, signal } from '@angular/core';
import { LkrPipe, WhenPipe } from './ui';
import { SCENARIO_LABEL, Scenario } from '../core/models';

type Row = { weekEnding: string } & Record<Scenario, number>;

/** Stacked weekly bars of newly detected exposure, by scenario. */
@Component({
  selector: 'trend-chart',
  imports: [LkrPipe, WhenPipe],
  template: `
    <div class="legend" aria-hidden="true">
      @for (s of series; track s) {
        <span><i [style.background]="color(s)"></i>{{ label(s) }}</span>
      }
      <button class="table-toggle" (click)="asTable.set(!asTable())">{{ asTable() ? 'Show chart' : 'Show as table' }}</button>
    </div>

    @if (!asTable()) {
      <div class="plot" role="img" [attr.aria-label]="'Weekly detected exposure, last ' + rows().length + ' weeks'">
        <div class="grid">
          @for (t of ticks(); track t) {
            <div class="gl" [style.bottom.%]="(t / max()) * 100"><span>{{ t | lkr: true }}</span></div>
          }
        </div>
        <div class="cols">
          @for (r of rows(); track r.weekEnding; let i = $index) {
            <div class="col" (mouseenter)="hover.set(i)" (mouseleave)="hover.set(-1)" (focus)="hover.set(i)" (blur)="hover.set(-1)" tabindex="0"
                 [attr.aria-label]="'Week ending ' + (r.weekEnding | when) + ': ' + (total(r) | lkr)">
              <div class="stack">
                @for (s of series; track s) {
                  @if (r[s] > 0) {
                    <div class="seg" [style.height.%]="(r[s] / max()) * 100" [style.background]="color(s)"></div>
                  }
                }
              </div>
              <span class="x">{{ short(r.weekEnding) }}</span>
              @if (hover() === i) {
                <div class="tip" [class.left]="i > rows().length - 3">
                  <strong>Week ending {{ r.weekEnding | when }}</strong>
                  @for (s of series; track s) {
                    <div class="tr"><i [style.background]="color(s)"></i>{{ label(s) }}<b>{{ r[s] | lkr }}</b></div>
                  }
                  <div class="tr total">Total<b>{{ total(r) | lkr }}</b></div>
                </div>
              }
            </div>
          }
        </div>
      </div>
    } @else {
      <table class="data">
        <thead><tr><th>Week ending</th>@for (s of series; track s) {<th class="r">{{ label(s) }}</th>}<th class="r">Total</th></tr></thead>
        <tbody>
          @for (r of rows(); track r.weekEnding) {
            <tr><td>{{ r.weekEnding | when }}</td>@for (s of series; track s) {<td class="r">{{ r[s] | lkr }}</td>}<td class="r">{{ total(r) | lkr }}</td></tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: `
    :host { display: block; }
    .legend { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; font-size: 12.5px; color: var(--ink-2); margin-bottom: 14px; }
    .legend span { display: inline-flex; align-items: center; gap: 6px; }
    .legend i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
    .table-toggle { margin-left: auto; background: none; border: 0; color: var(--accent); font: inherit; cursor: pointer; padding: 0; }
    .plot { position: relative; height: 220px; padding-left: 58px; }
    .grid { position: absolute; inset: 0 0 22px 58px; }
    .gl { position: absolute; left: 0; right: 0; border-top: 1px solid var(--line); }
    .gl span { position: absolute; right: calc(100% + 8px); top: -8px; font-size: 11px; color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .cols { position: absolute; inset: 0 0 0 58px; display: flex; gap: 6px; }
    .col { flex: 1; position: relative; display: flex; flex-direction: column; justify-content: flex-end; padding-bottom: 22px; outline: none; cursor: default; }
    .col:hover .stack, .col:focus-visible .stack { filter: brightness(1.15); }
    .col:focus-visible { box-shadow: inset 0 0 0 1.5px var(--accent); border-radius: 6px; }
    .stack { height: 100%; display: flex; flex-direction: column-reverse; gap: 2px; width: min(70%, 28px); margin: 0 auto; }
    .seg { width: 100%; border-radius: 2px; }
    .seg:last-child { border-radius: 4px 4px 2px 2px; }
    .x { position: absolute; bottom: 0; left: 0; right: 0; text-align: center; font-size: 11px; color: var(--muted); white-space: nowrap; }
    .tip {
      position: absolute; bottom: calc(100% - 30px); left: 50%; transform: translateX(-10%); z-index: 5; min-width: 220px;
      background: var(--raise); border: 1px solid var(--line-2); border-radius: 12px; padding: 10px 12px; font-size: 12.5px;
      box-shadow: 0 18px 36px -16px rgba(0,0,0,.6); pointer-events: none;
    }
    .tip.left { left: auto; right: 50%; transform: translateX(10%); }
    .tip strong { display: block; margin-bottom: 6px; font-weight: 600; }
    .tr { display: flex; align-items: center; gap: 6px; color: var(--ink-2); padding: 2px 0; }
    .tr i { width: 8px; height: 8px; border-radius: 2px; }
    .tr b { margin-left: auto; color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
    .tr.total { border-top: 1px solid var(--line); margin-top: 4px; padding-top: 6px; }
  `,
})
export class TrendChartComponent {
  rows = input.required<Row[]>();
  series: Scenario[] = ['PROCUREMENT', 'INVENTORY', 'DISCOUNT'];
  hover = signal(-1);
  asTable = signal(false);

  total = (r: Row) => r.PROCUREMENT + r.INVENTORY + r.DISCOUNT;
  max = computed(() => {
    const m = Math.max(1, ...this.rows().map(this.total));
    const step = this.niceStep(m / 4);
    return Math.ceil(m / step) * step;
  });
  ticks = computed(() => {
    const step = this.max() / 4;
    return [0, 1, 2, 3, 4].map((i) => Math.round(i * step));
  });

  label(s: Scenario) { return SCENARIO_LABEL[s]; }
  color(s: Scenario) { return `var(--s-${s.toLowerCase()})`; }
  short(d: string) { return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }

  private niceStep(raw: number) {
    const p = 10 ** Math.floor(Math.log10(raw));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }
}
