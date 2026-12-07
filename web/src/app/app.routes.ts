import { Routes } from '@angular/router';
import { authGuard, guestGuard, homeRedirect, roleGuard } from './core/guards';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    title: 'Sign in | Sentinel',
    loadComponent: () => import('./pages/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/shell/shell.component').then((m) => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', canActivate: [homeRedirect], children: [] },
      { path: 'dashboard', canActivate: [roleGuard('admin', 'manager')], title: 'Overview | Sentinel', loadComponent: () => import('./pages/dashboard/dashboard.component').then((m) => m.DashboardComponent) },
      { path: 'procurement', canActivate: [roleGuard('admin', 'manager', 'procurement')], title: 'Supplier pricing | Sentinel', loadComponent: () => import('./pages/procurement/procurement.component').then((m) => m.ProcurementComponent) },
      { path: 'inventory', canActivate: [roleGuard('admin', 'manager', 'storekeeper')], title: 'Inventory loss | Sentinel', loadComponent: () => import('./pages/inventory/inventory.component').then((m) => m.InventoryComponent) },
      { path: 'sales', canActivate: [roleGuard('admin', 'manager', 'sales')], title: 'Sales discounts | Sentinel', loadComponent: () => import('./pages/sales/sales.component').then((m) => m.SalesComponent) },
      { path: 'approvals', title: 'Approvals | Sentinel', canActivate: [roleGuard('admin', 'manager')], loadComponent: () => import('./pages/approvals/approvals.component').then((m) => m.ApprovalsComponent) },
      { path: 'alerts', canActivate: [roleGuard('admin', 'manager')], title: 'Alerts | Sentinel', loadComponent: () => import('./pages/alerts/alerts.component').then((m) => m.AlertsComponent) },
      { path: 'settings', title: 'Rules | Sentinel', canActivate: [roleGuard('admin', 'manager')], loadComponent: () => import('./pages/settings/settings.component').then((m) => m.SettingsComponent) },
    ],
  },
  { path: '**', redirectTo: '' },
];
