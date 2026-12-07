export type Role = 'admin' | 'manager' | 'procurement' | 'storekeeper' | 'sales';
export type Risk = 'ok' | 'low' | 'medium' | 'high';
export type Scenario = 'PROCUREMENT' | 'INVENTORY' | 'DISCOUNT';
export type AlertStatus = 'OPEN' | 'INVESTIGATING' | 'RESOLVED' | 'DISMISSED';
export type InvoiceStatus = 'COMPLETED' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export interface User {
  id: string;
  username: string;
  name: string;
  role: Role;
  title: string;
  code?: string;
  branchId: string;
  lastLoginAt?: string;
}

export interface Part { id: string; sku: string; name: string; category: string; normalPrice: number; sellingPrice: number; }
export interface Supplier { id: string; name: string; country: string; }
export interface Branch { id: string; name: string; }
export interface Warehouse { id: string; name: string; branchId: string; }

export interface Settings {
  procurement: { warnVariancePct: number; highVariancePct: number; zScoreLimit: number; repeatSupplierCount: number };
  inventory: { tolerancePct: number; highVariancePct: number };
  discount: { approvalLimitPct: number; highDiscountPct: number; repeatCustomerCount: number; peerOutlierRatio: number };
}

export interface Lookups {
  company: string;
  parts: Part[];
  suppliers: Supplier[];
  branches: Branch[];
  warehouses: Warehouse[];
  users: User[];
  settings: Settings;
}

export interface PurchaseEvaluation { normalPrice: number; variancePct: number; overpayment: number; zScore: number; risk: Risk; }
export interface Purchase {
  id: string; date: string; partId: string; supplierId: string; branchId: string; buyerId: string;
  qty: number; unitPrice: number; total: number; evaluation: PurchaseEvaluation; createdAt: string;
}

export interface StockEvaluation { unitCost: number; expected: number; variance: number; variancePct: number; loss: number; risk: Risk; }
export interface StockCount {
  id: string; date: string; warehouseId: string; partId: string;
  opening: number; purchases: number; sales: number; actual: number; countedBy: string;
  evaluation: StockEvaluation; createdAt: string;
}

export interface InvoiceItem { partId: string; qty: number; unitPrice: number; }
export interface InvoiceEvaluation { gross: number; net: number; discountRate: number; needsApproval: boolean; excessDiscount: number; risk: Risk; }
export interface Invoice {
  id: string; number: string; date: string; branchId: string; salespersonId: string; customer: string;
  items: InvoiceItem[]; discount: number; discountReason: string; status: InvoiceStatus;
  approval: { by: string; at: string; decision: string; note: string } | null;
  evaluation: InvoiceEvaluation; createdAt: string;
}

export interface FraudAlert {
  id: string; scenario: Scenario; severity: Exclude<Risk, 'ok'>; title: string; detail: string;
  refType: string; refId: string; amountAtRisk: number; subjectUserId?: string; key: string;
  status: AlertStatus; createdAt: string; updatedAt: string;
  notes: { at: string; by: string; text: string }[];
}

export interface EmployeePattern {
  id: string; name: string; code?: string; invoices: number; gross: number; discount: number;
  avgRate: number; maxRate: number; overLimit: number; peerAvgRate: number; peerRatio: number; outlier: boolean;
}
export interface RepeatCustomer {
  salespersonId: string; salesperson: string; customer: string; invoices: number; highDiscount: number;
  discount: number; gross: number; avgRate: number; flagged: boolean;
}

export interface SupplierRisk extends Supplier {
  purchases: number; spend: number; flagged: number; overpayment: number; avgVariancePct: number;
}

export interface ScenarioSummary { openAlerts: number; exposure: number; riskIndex: number; }
export interface Dashboard {
  totals: { exposure: number; openAlerts: number; highAlerts: number; pendingApprovals: number; purchasesReviewed: number; stockCounts: number; invoices: number };
  scenarios: Record<Scenario, ScenarioSummary>;
  trend: ({ weekEnding: string } & Record<Scenario, number>)[];
  recentAlerts: FraudAlert[];
  peopleAtRisk: { id: string; name: string; title: string; alerts: number; exposure: number }[];
}

export interface AuditEntry { id: string; at: string; userId: string | null; action: string; detail: string; }

export const SCENARIO_LABEL: Record<Scenario, string> = {
  PROCUREMENT: 'Supplier pricing',
  INVENTORY: 'Inventory loss',
  DISCOUNT: 'Sales discounts',
};

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrator',
  manager: 'Manager',
  procurement: 'Procurement',
  storekeeper: 'Warehouse',
  sales: 'Sales',
};
