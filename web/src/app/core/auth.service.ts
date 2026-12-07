import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Role, User } from './models';

const TOKEN_KEY = 'ffds.token';
const USER_KEY = 'ffds.user';

function read<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);

  readonly token = signal<string | null>(read<string>(TOKEN_KEY));
  readonly user = signal<User | null>(read<User>(USER_KEY));
  readonly isLoggedIn = computed(() => !!this.token() && !!this.user());

  async login(username: string, password: string): Promise<User> {
    const res = await firstValueFrom(
      this.http.post<{ token: string; user: User }>('/api/auth/login', { username, password })
    );
    this.token.set(res.token);
    this.user.set(res.user);
    try {
      localStorage.setItem(TOKEN_KEY, JSON.stringify(res.token));
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    } catch {
      /* storage unavailable - session stays in memory */
    }
    return res.user;
  }

  logout(redirect = true) {
    this.token.set(null);
    this.user.set(null);
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    } catch {}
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
