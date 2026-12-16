import { Component, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { filter } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { CountsStore } from '../../core/counts.store';
import { ThemeService } from '../../core/theme.service';
import { ROLE_LABEL, Role } from '../../core/models';

interface NavItem { path: string; label: string; icon: string; roles?: Role[]; badge?: () => number; tone?: 'high' | 'medium'; }

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, LucideAngularModule],
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
})
export class ShellComponent {
  auth = inject(AuthService);
  lookups = inject(LookupStore);
  counts = inject(CountsStore);
  theme = inject(ThemeService);
  private router = inject(Router);

  ready = signal(false);
  loadError = signal('');
  navOpen = signal(false);

  private all: { group: string; items: NavItem[] }[] = [
    { group: 'Monitor', items: [
      { path: '/dashboard', label: 'Overview', icon: 'gauge', roles: ['admin', 'manager'] },
      { path: '/alerts', label: 'Alerts', icon: 'siren', roles: ['admin', 'manager'], badge: () => this.counts.openAlerts(), tone: 'high' },
      { path: '/approvals', label: 'Approvals', icon: 'shield-check', roles: ['admin', 'manager'], badge: () => this.counts.pendingApprovals(), tone: 'medium' },
    ] },
    { group: 'Purchasing and payables', items: [
      { path: '/procurement', label: 'Supplier pricing', icon: 'truck', roles: ['admin', 'manager', 'procurement'] },
      { path: '/three-way-match', label: 'Three-way match', icon: 'file-check', roles: ['admin', 'manager', 'accounts', 'storekeeper', 'procurement'] },
      { path: '/supplier-payments', label: 'Supplier payments', icon: 'landmark', roles: ['admin', 'manager', 'accounts'] },
      { path: '/supplier-concentration', label: 'Supplier concentration', icon: 'handshake', roles: ['admin', 'manager'] },
    ] },
    { group: 'Inventory', items: [
      { path: '/inventory', label: 'Stock and returns', icon: 'warehouse', roles: ['admin', 'manager', 'storekeeper'] },
    ] },
    { group: 'Sales, cash and bank', items: [
      { path: '/sales', label: 'Sales discounts', icon: 'receipt', roles: ['admin', 'manager', 'sales'] },
      { path: '/margins', label: 'Margins', icon: 'trending-down', roles: ['admin', 'manager'] },
      { path: '/refunds', label: 'Refunds', icon: 'undo-2', roles: ['admin', 'manager', 'sales', 'cashier'] },
      { path: '/cash', label: 'Cash reconciliation', icon: 'banknote', roles: ['admin', 'manager', 'cashier'] },
      { path: '/bank-reconciliation', label: 'Bank reconciliation', icon: 'file-spreadsheet', roles: ['admin', 'manager'] },
    ] },
    { group: 'Configure', items: [
      { path: '/settings', label: 'Detection rules', icon: 'sliders-horizontal', roles: ['admin', 'manager'] },
    ] },
  ];

  nav = computed(() => {
    const u = this.auth.user();
    return this.all
      .map((g) => ({ ...g, items: g.items.filter((i) => !i.roles || (u && i.roles.includes(u.role))) }))
      .filter((g) => g.items.length);
  });

  roleLabel = computed(() => (this.auth.user() ? ROLE_LABEL[this.auth.user()!.role] : ''));
  initials = computed(() =>
    (this.auth.user()?.name ?? '').split(' ').map((p) => p[0]).slice(0, 2).join('')
  );

  constructor() {
    this.lookups.load().then(
      () => this.ready.set(true),
      (e) => this.loadError.set(e?.error?.message || 'The stored data could not be loaded. Reload the page.')
    );
    if (this.auth.isAnalyst) this.counts.refresh();
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => {
      this.navOpen.set(false);
      if (this.auth.isAnalyst) this.counts.refresh();
    });
  }
}
