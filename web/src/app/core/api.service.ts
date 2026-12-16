import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  CashUp, CollusionRow, MarginRow, OrderStatus, Payment, Quotation, Receipt, Refund, RefundEvaluation, RefundPattern,
  StockReturn, SupplierDetail, SupplierInvoice, ThreeWayEvaluation, HoldReason, Risk,
  AuditEntry, Dashboard, EmployeePattern, FraudAlert, Invoice, Lookups, Purchase,
  PurchaseEvaluation, RepeatCustomer, Settings, StockCount, SupplierRisk, User, BankStatement,
} from './models';
import { LocalApi } from '../data/local-api';
import { ApiError } from '../data/api-error';
import { AuthService } from './auth.service';

/**
 * The screens' only way to read and change data. Everything runs in the browser
 * against LocalApi (saved in localStorage); results are returned as Observables
 * so screens work the same way they would with an HTTP back end.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private local = inject(LocalApi);
  private auth = inject(AuthService);

  /** Runs a call as the signed-in user. Errors come back as ApiError (status + message). */
  private run<T>(fn: (u: User) => T): Observable<T> {
    return new Observable<T>((sub) => {
      // Defer to a microtask so callers behave as with a real request.
      queueMicrotask(() => {
        try {
          const user = this.local.userById(this.auth.user()?.id ?? null);
          sub.next(fn(user));
          sub.complete();
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) this.auth.logout();
          sub.error(err instanceof ApiError ? err : new ApiError(500, `Something went wrong: ${(err as Error)?.message ?? err}`));
          if (!(err instanceof ApiError)) console.error(err);
        }
      });
    });
  }

  lookups() { return this.run((u) => this.local.lookups(u) as Lookups); }
  dashboard() { return this.run((u) => this.local.dashboard(u) as Dashboard); }

  /* Scenario 1 */
  purchases() { return this.run((u) => this.local.purchases(u) as Purchase[]); }
  previewPurchase(body: Partial<Purchase>) { return this.run((u) => this.local.previewPurchase(u, body) as PurchaseEvaluation); }
  createPurchase(body: Partial<Purchase>) {
    return this.run((u) => this.local.createPurchase(u, body) as { record: Purchase; alerts: FraudAlert[] });
  }
  supplierRisk() { return this.run((u) => this.local.supplierRisk(u) as SupplierRisk[]); }

  /* Scenario 2 */
  stockCounts() { return this.run((u) => this.local.stockCounts(u) as StockCount[]); }
  createStockCount(body: Partial<StockCount>) {
    return this.run((u) => this.local.createStockCount(u, body) as { record: StockCount; alerts: FraudAlert[] });
  }
  stockReturns() { return this.run((u) => this.local.stockReturns(u) as StockReturn[]); }
  createStockReturn(body: Partial<StockReturn>) { return this.run((u) => this.local.createStockReturn(u, body) as { record: StockReturn }); }

  /* Scenario 3 (and 8, via invoices) */
  invoices() { return this.run((u) => this.local.invoices(u) as Invoice[]); }
  createInvoice(body: Partial<Invoice>) {
    return this.run((u) => this.local.createInvoice(u, body) as { record: Invoice; alerts: FraudAlert[] });
  }
  decideInvoice(id: string, decision: 'APPROVED' | 'REJECTED', note: string) {
    return this.run((u) => this.local.decideInvoice(u, id, { decision, note }) as Invoice);
  }
  salesPatterns() {
    return this.run((u) => this.local.salesPatterns(u) as { employees: EmployeePattern[]; repeatCustomers: RepeatCustomer[] });
  }

  /* Scenario 4 */
  threeWay() { return this.run((u) => this.local.threeWay(u) as { orders: OrderStatus[]; invoices: SupplierInvoice[]; receipts: Receipt[] }); }
  createReceipt(body: Partial<Receipt>) { return this.run((u) => this.local.createReceipt(u, body) as { record: Receipt }); }
  previewSupplierInvoice(body: Partial<SupplierInvoice>) { return this.run((u) => this.local.previewSupplierInvoice(u, body) as ThreeWayEvaluation); }
  createSupplierInvoice(body: Partial<SupplierInvoice>) {
    return this.run((u) => this.local.createSupplierInvoice(u, body) as { record: SupplierInvoice; alerts: FraudAlert[] });
  }

  decideSupplierInvoice(id: string, body: { decision: 'APPROVED' | 'REJECTED' | 'PARTIAL' | 'OVERRIDE'; note: string; confirmed?: boolean }) {
    return this.run((u) => this.local.decideSupplierInvoice(u, id, body) as SupplierInvoice);
  }

  /* Scenario 11 */
  bankStatements() { return this.run((u) => this.local.bankStatements(u) as BankStatement[]); }
  importBankStatement(body: { fileName: string; account: string; lines: unknown[] }) {
    return this.run((u) => this.local.importBankStatement(u, body) as { record: BankStatement; alerts: FraudAlert[] });
  }
  deleteBankStatement(id: string) { return this.run((u) => this.local.deleteBankStatement(u, id)); }
  sampleStatement() { return this.run((u) => this.local.sampleStatement(u)); }

  /* Scenarios 5 + 9 */
  suppliers() { return this.run((u) => this.local.suppliers(u) as SupplierDetail[]); }
  changeBank(id: string, body: { bankName: string; accountNo: string; requestChannel: string }) {
    return this.run((u) => this.local.changeBank(u, id, body) as { supplier: SupplierDetail });
  }
  verifyBank(id: string, body: { method: string; note: string; confirmed: boolean }) {
    return this.run((u) => this.local.verifyBank(u, id, body) as { supplier: SupplierDetail; released: string[] });
  }
  payments() { return this.run((u) => this.local.payments(u) as Payment[]); }
  previewPayment(body: Partial<Payment>) { return this.run((u) => this.local.previewPayment(u, body) as { reasons: HoldReason[]; risk: Risk }); }
  createPayment(body: Partial<Payment>) { return this.run((u) => this.local.createPayment(u, body) as { record: Payment; alerts: FraudAlert[] }); }
  decidePayment(id: string, decision: 'RELEASED' | 'REJECTED', note: string) {
    return this.run((u) => this.local.decidePayment(u, id, { decision, note }) as Payment);
  }

  /* Scenario 6 */
  cashUps() { return this.run((u) => this.local.cashUps(u) as CashUp[]); }
  createCashUp(body: Partial<CashUp>) { return this.run((u) => this.local.createCashUp(u, body) as { record: CashUp; alerts: FraudAlert[] }); }

  /* Scenario 7 */
  refunds() { return this.run((u) => this.local.refunds(u) as Refund[]); }
  previewRefund(body: Partial<Refund>) { return this.run((u) => this.local.previewRefund(u, body) as RefundEvaluation); }
  createRefund(body: Partial<Refund>) { return this.run((u) => this.local.createRefund(u, body) as { record: Refund; alerts: FraudAlert[] }); }
  decideRefund(id: string, decision: 'APPROVED' | 'REJECTED', note: string, override = false) {
    return this.run((u) => this.local.decideRefund(u, id, { decision, note, override }) as Refund);
  }
  refundPatterns() { return this.run((u) => this.local.refundPatterns(u) as { employees: RefundPattern[] }); }

  /* Scenario 8 */
  margins() { return this.run((u) => this.local.margins(u) as { lines: MarginRow[]; minimums: Record<string, number> }); }

  /* Scenario 10 */
  collusion() { return this.run((u) => this.local.collusion(u) as { buyers: CollusionRow[]; quotations: Quotation[] }); }
  createQuotation(body: Partial<Quotation>) { return this.run((u) => this.local.createQuotation(u, body) as { record: Quotation }); }

  /* Alerts, settings, data */
  alerts() { return this.run((u) => this.local.alerts(u) as FraudAlert[]); }
  updateAlert(id: string, body: { status?: string; note?: string }) { return this.run((u) => this.local.updateAlert(u, id, body) as FraudAlert); }
  settings() { return this.run((u) => this.local.settings(u) as Settings); }
  saveSettings(s: Settings) { return this.run((u) => this.local.saveSettings(u, s) as Settings); }
  audit() { return this.run((u) => this.local.audit(u) as AuditEntry[]); }
  storageInfo() { return this.run((u) => this.local.storageInfo(u)); }
  exportData() { return this.run((u) => this.local.exportData(u)); }
  importData(json: string) { return this.run((u) => this.local.importData(u, json)); }
  resetData() { return this.run((u) => this.local.resetData(u)); }
}
