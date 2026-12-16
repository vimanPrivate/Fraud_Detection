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
      { path: 'three-way-match', canActivate: [roleGuard('admin', 'manager', 'accounts', 'storekeeper', 'procurement')], title: 'Three-way match | Sentinel', loadComponent: () => import('./pages/three-way/three-way.component').then((m) => m.ThreeWayComponent) },
      { path: 'supplier-payments', canActivate: [roleGuard('admin', 'manager', 'accounts')], title: 'Supplier payments | Sentinel', loadComponent: () => import('./pages/payments/payments.component').then((m) => m.PaymentsComponent) },
      { path: 'supplier-concentration', canActivate: [roleGuard('admin', 'manager')], title: 'Supplier concentration | Sentinel', loadComponent: () => import('./pages/collusion/collusion.component').then((m) => m.CollusionComponent) },
      { path: 'cash', canActivate: [roleGuard('admin', 'manager', 'cashier')], title: 'Cash reconciliation | Sentinel', loadComponent: () => import('./pages/cash/cash.component').then((m) => m.CashComponent) },
      { path: 'refunds', canActivate: [roleGuard('admin', 'manager', 'sales', 'cashier')], title: 'Refunds | Sentinel', loadComponent: () => import('./pages/refunds/refunds.component').then((m) => m.RefundsComponent) },
      { path: 'margins', canActivate: [roleGuard('admin', 'manager')], title: 'Margins | Sentinel', loadComponent: () => import('./pages/margins/margins.component').then((m) => m.MarginsComponent) },
      { path: 'bank-reconciliation', canActivate: [roleGuard('admin', 'manager')], title: 'Bank reconciliation | Sentinel', loadComponent: () => import('./pages/bank/bank.component').then((m) => m.BankComponent) },
      { path: 'approvals', title: 'Approvals | Sentinel', canActivate: [roleGuard('admin', 'manager')], loadComponent: () => import('./pages/approvals/approvals.component').then((m) => m.ApprovalsComponent) },
      { path: 'alerts', canActivate: [roleGuard('admin', 'manager')], title: 'Alerts | Sentinel', loadComponent: () => import('./pages/alerts/alerts.component').then((m) => m.AlertsComponent) },
      { path: 'settings', title: 'Rules | Sentinel', canActivate: [roleGuard('admin', 'manager')], loadComponent: () => import('./pages/settings/settings.component').then((m) => m.SettingsComponent) },
    ],
  },
  { path: '**', redirectTo: '' },
];
