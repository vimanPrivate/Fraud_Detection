import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import {
  AuditEntry, Dashboard, EmployeePattern, FraudAlert, Invoice, Lookups, Purchase,
  PurchaseEvaluation, RepeatCustomer, Settings, StockCount, SupplierRisk,
} from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = '/api';

  lookups() { return this.http.get<Lookups>(`${this.base}/lookups`); }
  dashboard() { return this.http.get<Dashboard>(`${this.base}/dashboard`); }

  purchases() { return this.http.get<Purchase[]>(`${this.base}/purchases`); }
  previewPurchase(body: Partial<Purchase>) { return this.http.post<PurchaseEvaluation>(`${this.base}/purchases/preview`, body); }
  createPurchase(body: Partial<Purchase>) {
    return this.http.post<{ record: Purchase; alerts: FraudAlert[] }>(`${this.base}/purchases`, body);
  }
  supplierRisk() { return this.http.get<SupplierRisk[]>(`${this.base}/suppliers/risk`); }

  stockCounts() { return this.http.get<StockCount[]>(`${this.base}/stock-counts`); }
  createStockCount(body: Partial<StockCount>) {
    return this.http.post<{ record: StockCount; alerts: FraudAlert[] }>(`${this.base}/stock-counts`, body);
  }

  invoices() { return this.http.get<Invoice[]>(`${this.base}/invoices`); }
  createInvoice(body: Partial<Invoice>) {
    return this.http.post<{ record: Invoice; alerts: FraudAlert[] }>(`${this.base}/invoices`, body);
  }
  decideInvoice(id: string, decision: 'APPROVED' | 'REJECTED', note: string) {
    return this.http.post<Invoice>(`${this.base}/invoices/${id}/decision`, { decision, note });
  }
  salesPatterns() {
    return this.http.get<{ employees: EmployeePattern[]; repeatCustomers: RepeatCustomer[] }>(`${this.base}/sales/patterns`);
  }

  alerts() { return this.http.get<FraudAlert[]>(`${this.base}/alerts`); }
  updateAlert(id: string, body: { status?: string; note?: string }) {
    return this.http.patch<FraudAlert>(`${this.base}/alerts/${id}`, body);
  }

  settings() { return this.http.get<Settings>(`${this.base}/settings`); }
  saveSettings(s: Settings) { return this.http.put<Settings>(`${this.base}/settings`, s); }
  audit() { return this.http.get<AuditEntry[]>(`${this.base}/audit`); }
}
