import { Component, computed, input, signal, OnInit } from '@angular/core';

/**
 * Speedometer-style risk gauge (0-100). The needle sweeps once on load;
 * that is the page's single orchestrated motion.
 */
@Component({
  selector: 'risk-gauge',
  template: `
    <svg viewBox="0 0 220 166" role="img" [attr.aria-label]="label() + ' risk index ' + value() + ' of 100, ' + zoneText()">
      <!-- track -->
      <path [attr.d]="track" class="track" />
      <!-- zones -->
      <path [attr.d]="arc(0, 35, 66)" class="zone ok" />
      <path [attr.d]="arc(35, 70, 66)" class="zone medium" />
      <path [attr.d]="arc(70, 100, 66)" class="zone high" />
      <!-- value -->
      <path [attr.d]="arc(0, shown())" class="value" [class]="'value ' + zone()" />
      <!-- ticks -->
      @for (t of ticks; track t.v) {
        <line [attr.x1]="t.x1" [attr.y1]="t.y1" [attr.x2]="t.x2" [attr.y2]="t.y2" [class.major]="t.major" class="tick" />
      }
      @for (t of labels; track t.v) {
        <text [attr.x]="t.x" [attr.y]="t.y" class="tick-label">{{ t.v }}</text>
      }
      <!-- needle -->
      <g class="needle" [style.transform]="'rotate(' + needleAngle() + 'deg)'">
        <path d="M110 104 L108 102 L110 40 L112 102 Z" />
      </g>
      <circle cx="110" cy="104" r="7" class="hub" />
      <circle cx="110" cy="104" r="2.5" class="hub-dot" />
      <text x="110" y="140" class="val">{{ value() }}</text>
      <text x="110" y="160" class="zone-text" [class]="'zone-text ' + zone()">{{ zoneText() }}</text>
    </svg>
  `,
  styles: `
    :host { display: block; position: relative; }
    svg { width: 100%; display: block; overflow: visible; }
    .track { fill: none; stroke: var(--line); stroke-width: 14; stroke-linecap: round; }
    .zone { fill: none; stroke-width: 2.5; opacity: .5; stroke-dasharray: 1 3; }
    .zone.ok { stroke: var(--ok); } .zone.medium { stroke: var(--medium); } .zone.high { stroke: var(--high); }
    .value { fill: none; stroke-width: 14; stroke-linecap: round; transition: d .9s var(--ease); }
    .value.ok { stroke: var(--ok); } .value.medium { stroke: var(--medium); } .value.high { stroke: var(--high); }
    .tick { stroke: var(--line-2); stroke-width: 1.2; }
    .tick.major { stroke: var(--muted); stroke-width: 1.6; }
    .tick-label { fill: var(--muted); font-size: 9px; text-anchor: middle; dominant-baseline: middle; font-family: var(--font-body); }
    .needle { transform-origin: 110px 104px; transition: transform 1.1s cubic-bezier(.3, 1.35, .4, 1); }
    .needle path { fill: var(--ink); }
    .hub { fill: var(--panel); stroke: var(--ink); stroke-width: 2; }
    .hub-dot { fill: var(--ink); }
    .val { font-family: var(--font-display); font-size: 28px; font-weight: 650; fill: var(--ink); text-anchor: middle; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
    .zone-text { font-family: var(--font-body); font-size: 11px; font-weight: 600; text-anchor: middle; }
    .zone-text.ok { fill: var(--ok); } .zone-text.medium { fill: var(--medium); } .zone-text.high { fill: var(--high); }
  `,
})
export class GaugeComponent implements OnInit {
  value = input(0);
  label = input('');

  private readonly cx = 110;
  private readonly cy = 104;
  private readonly r = 80;
  private readonly start = 150; // degrees, SVG coords (clockwise)
  private readonly sweep = 240;

  shown = signal(0);
  zone = computed(() => (this.value() >= 70 ? 'high' : this.value() >= 35 ? 'medium' : 'ok'));
  zoneText = computed(() => ({ high: 'Act now', medium: 'Watch closely', ok: 'Within normal' })[this.zone()]);
  needleAngle = computed(() => -120 + (this.shown() / 100) * this.sweep);

  track = this.arc(0, 100);
  ticks = Array.from({ length: 21 }, (_, i) => {
    const v = i * 5;
    const major = v % 25 === 0;
    const a = this.angle(v);
    const r1 = this.r + 11, r2 = this.r + (major ? 18 : 15);
    return { v, major, x1: this.px(a, r1), y1: this.py(a, r1), x2: this.px(a, r2), y2: this.py(a, r2) };
  });
  labels = [0, 25, 50, 75, 100].map((v) => {
    const a = this.angle(v);
    return { v, x: this.px(a, this.r + 28), y: this.py(a, this.r + 28) };
  });

  ngOnInit() {
    const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) this.shown.set(this.value());
    else requestAnimationFrame(() => setTimeout(() => this.shown.set(this.value()), 120));
  }

  arc(from: number, to: number, r = this.r): string {
    to = Math.max(from + 0.01, to);
    const a1 = this.angle(from), a2 = this.angle(to);
    const large = ((to - from) / 100) * this.sweep > 180 ? 1 : 0;
    return `M ${this.px(a1, r)} ${this.py(a1, r)} A ${r} ${r} 0 ${large} 1 ${this.px(a2, r)} ${this.py(a2, r)}`;
  }
  private angle(v: number) { return ((this.start + (v / 100) * this.sweep) * Math.PI) / 180; }
  private px(a: number, r: number) { return +(this.cx + r * Math.cos(a)).toFixed(2); }
  private py(a: number, r: number) { return +(this.cy + r * Math.sin(a)).toFixed(2); }
}
