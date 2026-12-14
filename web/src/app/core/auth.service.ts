import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Role, User } from './models';
import { LocalApi } from '../data/local-api';

const SESSION_KEY = 'sentinel.session';
const SESSION_HOURS = 8;

interface Session { userId: string; user: User; expiresAt: number; }

function readSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') as Session | null;
    return s && s.expiresAt > Date.now() ? s : null;
  } catch {
    return null;
  }
}

/** Sign-in state. The session (who is signed in) is kept in localStorage for 8 hours. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private router = inject(Router);
  private local = inject(LocalApi);

  readonly user = signal<User | null>(readSession()?.user ?? null);
  readonly isLoggedIn = computed(() => !!this.user());

  async login(username: string, password: string): Promise<User> {
    const user = this.local.login(username, password);
    this.user.set(user);
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: user.id, user, expiresAt: Date.now() + SESSION_HOURS * 3600e3 }));
    } catch {
      /* storage unavailable - the session lasts until the tab closes */
    }
    return user;
  }

  logout(redirect = true) {
    try { this.local.logout(this.user()); } catch { /* data may have been reset */ }
    this.user.set(null);
    try { localStorage.removeItem(SESSION_KEY); } catch {}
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
