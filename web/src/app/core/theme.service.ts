import { Injectable, inject, signal } from '@angular/core';
import { LocalStore } from '../data/local-store';

type Theme = 'dark' | 'light';

/** Light or dark theme, remembered in IndexedDB (loaded before the first screen). */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private store = inject(LocalStore);
  readonly theme = signal<Theme>(this.store.prefs.theme ?? 'dark');

  constructor() {
    this.apply(this.theme());
  }

  toggle() {
    const next: Theme = this.theme() === 'dark' ? 'light' : 'dark';
    this.theme.set(next);
    this.apply(next);
    this.store.savePrefs({ theme: next });
  }

  private apply(t: Theme) {
    document.documentElement.setAttribute('data-theme', t);
  }
}
