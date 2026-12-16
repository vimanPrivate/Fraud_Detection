import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Role, User } from './models';
import { LocalApi } from '../data/local-api';
import { LocalStore } from '../data/local-store';

const SESSION_HOURS = 8;

/** Sign-in state. The session (who is signed in) is kept in IndexedDB for 8 hours. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private router = inject(Router);
  private local = inject(LocalApi);
  private store = inject(LocalStore);

  // The store has loaded the session from IndexedDB before any screen is shown.
  readonly user = signal<User | null>(this.store.session?.user ?? null);
  readonly isLoggedIn = computed(() => !!this.user());

  async login(username: string, password: string): Promise<User> {
    const user = this.local.login(username, password);
    this.user.set(user);
    this.store.saveSession({ userId: user.id, user, expiresAt: Date.now() + SESSION_HOURS * 3600e3 });
    return user;
  }

  logout(redirect = true) {
    try { this.local.logout(this.user()); } catch { /* data may have been reset */ }
    this.user.set(null);
    this.store.saveSession(null);
    if (redirect) this.router.navigate(['/login']);
  }

  /** Landing page for a role: analysts get the overview, staff get their work screen. */
  homeFor(role?: Role): string {
    switch (role) {
      case 'procurement': return '/procurement';
      case 'storekeeper': return '/inventory';
      case 'sales': return '/sales';
      case 'cashier': return '/cash';
      case 'accounts': return '/supplier-payments';
      default: return '/dashboard';
    }
  }

  get isAnalyst() {
    return this.hasRole('admin', 'manager');
  }

  hasRole(...roles: Role[]) {
    const u = this.user();
    return !!u && roles.includes(u.role);
  }
}
