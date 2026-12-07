import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { Lookups } from './models';

/** Master data (parts, suppliers, users...) loaded once per session. */
@Injectable({ providedIn: 'root' })
export class LookupStore {
  private api = inject(ApiService);
  readonly data = signal<Lookups | null>(null);
  private loading: Promise<Lookups> | null = null;

  readonly parts = computed(() => this.data()?.parts ?? []);
  readonly suppliers = computed(() => this.data()?.suppliers ?? []);
  readonly warehouses = computed(() => this.data()?.warehouses ?? []);
  readonly users = computed(() => this.data()?.users ?? []);
  readonly settings = computed(() => this.data()?.settings);

  private index = computed(() => {
    const d = this.data();
    const map = <T extends { id: string }>(xs: T[] = []) => new Map(xs.map((x) => [x.id, x]));
    return {
      parts: map(d?.parts), suppliers: map(d?.suppliers), users: map(d?.users),
      warehouses: map(d?.warehouses), branches: map(d?.branches),
    };
  });

  load(force = false): Promise<Lookups> {
    if (!force && this.data()) return Promise.resolve(this.data()!);
    if (!force && this.loading) return this.loading;
    this.loading = firstValueFrom(this.api.lookups()).then((d) => {
      this.data.set(d);
      this.loading = null;
      return d;
    });
    return this.loading;
  }

  reset() { this.data.set(null); }

  part(id: string) { return this.index().parts.get(id); }
  partName(id: string) { return this.index().parts.get(id)?.name ?? id; }
  supplierName(id: string) { return this.index().suppliers.get(id)?.name ?? id; }
  userName(id?: string | null) { return id ? this.index().users.get(id)?.name ?? id : 'System'; }
  user(id: string) { return this.index().users.get(id); }
  warehouseName(id: string) { return this.index().warehouses.get(id)?.name ?? id; }
  branchName(id: string) { return this.index().branches.get(id)?.name ?? id; }
}
