import { Component, computed, inject, signal } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { LookupStore } from '../../core/lookup.store';
import { MarginRow } from '../../core/models';
import { UI } from '../../shared/ui';

@Component({
  selector: 'app-margins',
  imports: [...UI],
  templateUrl: './margins.component.html',
  styleUrl: './margins.component.scss',
})
export class MarginsComponent {
  private api = inject(ApiService);
  lk = inject(LookupStore);

  lines = signal<MarginRow[]>([]);
  minimums = signal<Record<string, number>>({});
  filter = signal<'below' | 'exceptions' | 'all'>('below');

  visible = computed(() =>
    this.lines().filter((l) =>
      this.filter() === 'all' ? true : this.filter() === 'exceptions' ? !!l.exception : l.below && !l.exception
    )
  );
  stats = computed(() => {
    const l = this.lines();
    const below = l.filter((x) => x.below && !x.exception);
    return {
      lines: l.length,
      below: below.length,
      loss: below.filter((x) => x.profit < 0).reduce((a, x) => a - x.profit, 0),
      exceptions: l.filter((x) => x.exception).length,
    };
  });
  categories = computed(() => Object.entries(this.minimums()).filter(([k]) => k !== 'default'));

  constructor() {
    this.api.margins().subscribe((r) => {
      this.lines.set(r.lines);
      this.minimums.set(r.minimums);
    });
  }

  category(partId: string) { return this.lk.part(partId)?.category ?? ''; }
  /** Diverging bar: zero sits in the middle; +/-60% fills each side. */
  barLeft(m: number) { return m < 0 ? 50 - Math.min(50, (-m / 60) * 50) : 50; }
  barWidth(m: number) { return Math.min(50, (Math.abs(m) / 60) * 50); }
  mark(m: number) { return 50 + Math.min(50, (m / 60) * 50); }
}
