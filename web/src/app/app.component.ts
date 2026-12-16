import { Component, effect, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { ToastService } from './core/toast.service';
import { ThemeService } from './core/theme.service';
import { LocalStore } from './data/local-store';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, LucideAngularModule],
  template: `
    <router-outlet />
    <div class="toasts" role="status" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast" [class]="'toast ' + t.kind">
          <lucide-icon [name]="t.kind === 'ok' ? 'circle-check' : t.kind === 'info' ? 'info' : 'triangle-alert'" [size]="18" />
          <div>
            <strong>{{ t.title }}</strong>
            @if (t.body) { <p>{{ t.body }}</p> }
          </div>
          <button class="x" (click)="toast.dismiss(t.id)" aria-label="Dismiss"><lucide-icon name="x" [size]="14" /></button>
        </div>
      }
    </div>
  `,
  styles: `
    .toasts { position: fixed; right: 20px; bottom: 20px; display: grid; gap: 10px; z-index: 100; width: min(380px, calc(100vw - 40px)); }
    .toast {
      display: grid; grid-template-columns: auto 1fr auto; gap: 12px; align-items: start;
      padding: 14px 14px 14px 16px; border-radius: 14px; background: var(--raise); border: 1px solid var(--line-2);
      box-shadow: 0 20px 40px -18px rgba(0,0,0,.6); animation: in .28s var(--ease);
    }
    .toast strong { font-weight: 600; display: block; }
    .toast p { color: var(--ink-2); font-size: 13px; margin-top: 2px; }
    .toast.ok lucide-icon { color: var(--ok); }
    .toast.high lucide-icon { color: var(--high); }
    .toast.medium lucide-icon { color: var(--medium); }
    .toast.info lucide-icon { color: var(--accent); }
    .toast.high { border-color: color-mix(in srgb, var(--high) 45%, transparent); }
    .x { background: none; border: 0; color: var(--muted); cursor: pointer; padding: 2px; }
    @keyframes in { from { opacity: 0; transform: translateY(8px) scale(.98); } }
  `,
})
export class AppComponent {
  toast = inject(ToastService);
  theme = inject(ThemeService); // applies saved theme on startup
  private store = inject(LocalStore);

  constructor() {
    // A background save to IndexedDB failed: tell the user.
    effect(() => {
      const msg = this.store.saveError();
      if (msg) {
        this.toast.show('high', 'Not saved', msg, 15000);
        this.store.saveError.set(null);
      }
    });
  }
}
