import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import {
  CashUp, CollusionRow, MarginRow, OrderStatus, Payment, Quotation, Receipt, Refund, RefundEvaluation, RefundPattern,
  StockReturn, SupplierDetail, SupplierInvoice, ThreeWayEvaluation, HoldReason, Risk,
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

  /* Scenario 4 */
  threeWay() { return this.http.get<{ orders: OrderStatus[]; invoices: SupplierInvoice[]; receipts: Receipt[] }>(`${this.base}/three-way`); }
  createReceipt(body: Partial<Receipt>) { return this.http.post<{ record: Receipt }>(`${this.base}/receipts`, body); }
  previewSupplierInvoice(body: Partial<SupplierInvoice>) { return this.http.post<ThreeWayEvaluation>(`${this.base}/supplier-invoices/preview`, body); }
  createSupplierInvoice(body: Partial<SupplierInvoice>) {
    return this.http.post<{ record: SupplierInvoice; alerts: FraudAlert[] }>(`${this.base}/supplier-invoices`, body);
  }

  /* Scenarios 5 + 9 */
  suppliers() { return this.http.get<SupplierDetail[]>(`${this.base}/suppliers`); }
  changeBank(id: string, body: { bankName: string; accountNo: string; requestChannel: string }) {
    return this.http.put<{ supplier: SupplierDetail }>(`${this.base}/suppliers/${id}/bank`, body);
  }
  verifyBank(id: string, body: { method: string; note: string; confirmed: boolean }) {
    return this.http.post<{ supplier: SupplierDetail; released: string[] }>(`${this.base}/suppliers/${id}/bank/verify`, body);
  }
  payments() { return this.http.get<Payment[]>(`${this.base}/payments`); }
  previewPayment(body: Partial<Payment>) { return this.http.post<{ reasons: HoldReason[]; risk: Risk }>(`${this.base}/payments/preview`, body); }
  createPayment(body: Partial<Payment>) { return this.http.post<{ record: Payment; alerts: FraudAlert[] }>(`${this.base}/payments`, body); }
  decidePayment(id: string, decision: 'RELEASED' | 'REJECTED', note: string) {
    return this.http.post<Payment>(`${this.base}/payments/${id}/decision`, { decision, note });
  }

  /* Scenario 6 */
  cashUps() { return this.http.get<CashUp[]>(`${this.base}/cash-ups`); }
  createCashUp(body: Partial<CashUp>) { return this.http.post<{ record: CashUp; alerts: FraudAlert[] }>(`${this.base}/cash-ups`, body); }

  /* Scenario 7 */
  stockReturns() { return this.http.get<StockReturn[]>(`${this.base}/stock-returns`); }
  createStockReturn(body: Partial<StockReturn>) { return this.http.post<{ record: StockReturn }>(`${this.base}/stock-returns`, body); }
  refunds() { return this.http.get<Refund[]>(`${this.base}/refunds`); }
  previewRefund(body: Partial<Refund>) { return this.http.post<RefundEvaluation>(`${this.base}/refunds/preview`, body); }
  createRefund(body: Partial<Refund>) { return this.http.post<{ record: Refund; alerts: FraudAlert[] }>(`${this.base}/refunds`, body); }
  decideRefund(id: string, decision: 'APPROVED' | 'REJECTED', note: string, override = false) {
    return this.http.post<Refund>(`${this.base}/refunds/${id}/decision`, { decision, note, override });
  }
  refundPatterns() { return this.http.get<{ employees: RefundPattern[] }>(`${this.base}/refunds/patterns`); }

  /* Scenario 8 */
  margins() { return this.http.get<{ lines: MarginRow[]; minimums: Record<string, number> }>(`${this.base}/margins`); }

  /* Scenario 10 */
  collusion() { return this.http.get<{ buyers: CollusionRow[]; quotations: Quotation[] }>(`${this.base}/collusion`); }
  createQuotation(body: Partial<Quotation>) { return this.http.post<{ record: Quotation }>(`${this.base}/quotations`, body); }

  alerts() { return this.http.get<FraudAlert[]>(`${this.base}/alerts`); }
  updateAlert(id: string, body: { status?: string; note?: string }) {
    return this.http.patch<FraudAlert>(`${this.base}/alerts/${id}`, body);
  }

  settings() { return this.http.get<Settings>(`${this.base}/settings`); }
  saveSettings(s: Settings) { return this.http.put<Settings>(`${this.base}/settings`, s); }
  audit() { return this.http.get<AuditEntry[]>(`${this.base}/audit`); }
}
