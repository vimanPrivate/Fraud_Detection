export type Role = 'admin' | 'manager' | 'procurement' | 'storekeeper' | 'sales' | 'cashier' | 'accounts';
export type Risk = 'ok' | 'low' | 'medium' | 'high';
export type Scenario =
  | 'PROCUREMENT' | 'THREE_WAY' | 'DUPLICATE_PAYMENT' | 'BANK_CHANGE' | 'COLLUSION'
  | 'INVENTORY' | 'DISCOUNT' | 'REFUND' | 'MARGIN' | 'CASH' | 'BANK_RECON';
export type Area = 'PURCHASING' | 'INVENTORY' | 'SALES' | 'CASH';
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
  phone?: string;
  handlesReturns?: boolean;
  lastLoginAt?: string;
}

export interface Part { id: string; sku: string; name: string; category: string; normalPrice: number; sellingPrice: number; }
export interface Supplier {
  id: string; name: string; country: string; short?: string; bankVerified?: boolean;
  contact?: { name: string; phone: string; email: string };
  exclusiveParts?: string[];
}
export interface SupplierBank {
  bankName: string; accountNo: string; changedAt: string; changedBy: string; requestChannel?: string;
  verified: boolean; verifiedAt?: string; verifiedBy?: string; verificationMethod?: string; verificationNote?: string;
  previous: { bankName: string; accountNo: string } | null;
}
export interface SupplierDetail extends Supplier { bank: SupplierBank; }
export interface Branch { id: string; name: string; }
export interface Warehouse { id: string; name: string; branchId: string; }

export interface Settings {
  procurement: { warnVariancePct: number; highVariancePct: number; zScoreLimit: number; repeatSupplierCount: number };
  inventory: { tolerancePct: number; highVariancePct: number };
  discount: { approvalLimitPct: number; highDiscountPct: number; repeatCustomerCount: number; peerOutlierRatio: number };
  threeWay: { priceTolerancePct: number };
  payments: { duplicateWindowDays: number; fuzzyMaxDistance: number; bankChangeHoldDays: number };
  cash: { toleranceLkr: number; highVarianceLkr: number; repeatShortageCount: number };
  refunds: { maxRefundRatePct: number; peerOutlierRatio: number };
  margin: Record<string, number>;
  collusion: { concentrationPct: number; minOrders: number; premiumPct: number };
  approvals: { allSalesInvoices: boolean; supplierInvoices: boolean; sameBranchOnly: boolean };
  bank: { dateWindowDays: number; amountToleranceLkr: number; bankChargeMaxLkr: number };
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
  approvedBy?: string | null;
}

export interface StockEvaluation { unitCost: number; expected: number; variance: number; variancePct: number; loss: number; risk: Risk; }
export interface StockCount {
  id: string; date: string; warehouseId: string; partId: string;
  opening: number; purchases: number; sales: number; actual: number; countedBy: string;
  evaluation: StockEvaluation; createdAt: string;
}

export interface InvoiceItem { partId: string; qty: number; unitPrice: number; }
export interface MarginLine {
  partId: string; revenue: number; cost: number; profit: number; marginPct: number; minMarginPct: number;
  below: boolean; risk: Risk; shortfall: number;
}
export interface InvoiceEvaluation {
  gross: number; net: number; discountRate: number; needsApproval: boolean; excessDiscount: number; risk: Risk;
  lines?: MarginLine[]; belowMargin?: boolean;
}
export interface Invoice {
  id: string; number: string; date: string; branchId: string; salespersonId: string; customer: string;
  items: InvoiceItem[]; discount: number; discountReason: string; status: InvoiceStatus;
  approval: { by: string; at: string; decision: string; note: string } | null;
  evaluation: InvoiceEvaluation; createdAt: string;
  priceException?: { type: 'CLEARANCE' | 'PROMOTION'; reference: string } | null;
  /** Why it was held: discount over the limit, or the "every invoice needs approval" setting. */
  approvalReason?: 'DISCOUNT' | 'POLICY' | null;
}

/* ---------- Scenario 4 ---------- */
export interface Receipt { id: string; purchaseId: string; date: string; receivedQty: number; receivedBy: string; note: string; createdAt: string; }
export interface ThreeWayEvaluation {
  orderedQty: number; receivedQty: number; alreadyInvoiced: number; payableQty: number; poPrice: number; excessQty: number;
  priceVariancePct: number; overpayment: number; risk: Risk;
  checks: { poExists: boolean; supplierMatches: boolean; qtyReceived: boolean; priceMatches: boolean };
}
export interface SupplierInvoice {
  id: string; supplierId: string; invoiceNo: string; invoiceDate: string; purchaseId: string; invoicedQty: number;
  unitPrice: number; amount: number; enteredBy: string; branchId?: string | null;
  status: 'MATCHED' | 'PENDING_APPROVAL' | 'APPROVED' | 'BLOCKED' | 'PARTIALLY_APPROVED' | 'OVERRIDDEN' | 'REJECTED';
  approval?: { by: string; at: string; decision: string; note: string; approvedAmount: number } | null;
  evaluation: ThreeWayEvaluation; createdAt: string;
}
export interface OrderStatus extends Purchase { receivedQty: number; invoicedQty: number; invoices: string[]; blocked: boolean; }

/* ---------- Scenarios 5 + 9 ---------- */
export interface HoldReason { code: 'DUPLICATE' | 'SAME_INVOICE_NO' | 'POSSIBLE_DUPLICATE' | 'BANK_CHANGE'; severity: Risk; matchId: string; detail: string; }
export type PaymentStatus = 'PAID' | 'CLEARED' | 'HELD' | 'RELEASED' | 'REJECTED';
export interface Payment {
  id: string; supplierId: string; invoiceNo: string; invoiceDate: string; amount: number; paymentDate: string;
  requestedBy: string; status: PaymentStatus; createdAt: string;
  evaluation: { normalisedNo: string; reasons: HoldReason[]; risk: Risk };
  decision: { by: string; at: string; decision: string; note: string } | null;
}

/* ---------- Scenario 6 ---------- */
export interface CashUp {
  id: string; date: string; branchId: string; cashierId: string;
  openingFloat: number; recordedSales: number; creditSales: number; cardPayments: number; qrPayments: number;
  cashExpenses: number; cashRefunds: number; cashHeldOnSite: number; deposited: number; note: string;
  evaluation: { expected: number; variance: number; variancePct: number; risk: Risk }; createdAt: string;
}

/* ---------- Scenario 7 ---------- */
export interface StockReturn { id: string; date: string; invoiceNumber: string; partId: string; qty: number; condition: string; receivedBy: string; }
export type RefundCheck = 'invoiceExists' | 'customerMatches' | 'itemPurchased' | 'returnedToStock' | 'amountCorrect' | 'independentApproval';
export interface RefundEvaluation { invoiceId: string | null; maxRefundable: number; checks: Record<RefundCheck, boolean | null>; failed: RefundCheck[]; risk: Risk; }
export interface Refund {
  id: string; date: string; invoiceNumber: string; customer: string; partId: string; qty: number; amount: number;
  returnNoteNo: string; reason: string; processedBy: string; status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  approval: { by: string; at: string; decision: string; note: string } | null; evaluation: RefundEvaluation; createdAt: string;
}
export interface RefundPattern {
  id: string; name: string; code?: string; handlesReturns: boolean; salesValue: number; refundValue: number; refunds: number;
  failedChecks: number; refundRatePct: number; peerRatePct: number; allowedRatePct: number; outlier: boolean;
}

/* ---------- Scenario 8 ---------- */
export interface MarginRow extends MarginLine {
  invoiceId: string; number: string; date: string; customer: string; salespersonId: string; qty: number; unitPrice: number;
  exception: Invoice['priceException'];
}

/* ---------- Scenario 10 ---------- */
export interface Quotation {
  id: string; date: string; buyerId: string; partId: string; qty: number;
  quotes: { supplierId: string; unitPrice: number }[]; selectedSupplierId: string; reason: string;
}
export interface CollusionRow {
  buyerId: string; buyer: string; orders: number; value: number;
  mix: { supplierId: string; name: string; orders: number; value: number; sharePct: number }[];
  topSupplierId: string; topSupplier: string; topSharePct: number; premiumPct: number; extraCost: number;
  quotations: number; bypassed: number; bypassedCost: number; selfApproved: number; topOrders: number;
  conflict: boolean; exclusiveSharePct: number; explained: boolean; indicators: string[]; risk: Risk;
}

/* ---------- Scenario 11: bank reconciliation ---------- */
export type BankLineStatus = 'MATCHED' | 'BANK_CHARGE' | 'UNRECORDED_DEBIT' | 'HELD_PAID' | 'PAID_TWICE' | 'WRONG_ACCOUNT' | 'UNRECORDED_CREDIT';
export interface BankLine {
  id: string; row: number; date: string; description: string; reference: string; debit: number; credit: number;
  balance: number | null; status: BankLineStatus; match: { type: 'cashUp' | 'payment'; id: string } | null; note: string;
}
export interface MissingRecord { type: 'cashUp' | 'payment'; id: string; date: string; amount: number; label: string; }
export interface BankStatement {
  id: string; fileName: string; account: string; uploadedBy: string; uploadedAt: string;
  periodFrom: string; periodTo: string; lines: BankLine[]; missingDeposits: MissingRecord[]; missingPayments: MissingRecord[];
  totals: { credits: number; debits: number; matched: number; exceptions: number };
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

export interface ScenarioSummary { openAlerts: number; highAlerts: number; exposure: number; riskIndex: number; }
export interface Dashboard {
  totals: { exposure: number; openAlerts: number; highAlerts: number; pendingApprovals: number; recordsChecked: number };
  areas: Record<Area, ScenarioSummary>;
  scenarios: Record<Scenario, ScenarioSummary>;
  trend: ({ weekEnding: string } & Record<Area, number>)[];
  recentAlerts: FraudAlert[];
  peopleAtRisk: { id: string; name: string; title: string; alerts: number; exposure: number; scenarios: Scenario[] }[];
}

export interface AuditEntry { id: string; at: string; userId: string | null; action: string; detail: string; }

export const SCENARIO_LABEL: Record<Scenario, string> = {
  PROCUREMENT: 'Supplier pricing',
  INVENTORY: 'Inventory loss',
  DISCOUNT: 'Sales discounts',
  THREE_WAY: 'Fake supplier invoices',
  DUPLICATE_PAYMENT: 'Duplicate payments',
  CASH: 'Cash reconciliation',
  REFUND: 'Fake refunds',
  MARGIN: 'Below-cost sales',
  BANK_CHANGE: 'Bank account changes',
  COLLUSION: 'Supplier collusion',
  BANK_RECON: 'Bank reconciliation',
};

/** Scenario number in the brief, shown next to labels. */
export const SCENARIO_NO: Record<Scenario, number> = {
  PROCUREMENT: 1, INVENTORY: 2, DISCOUNT: 3, THREE_WAY: 4, DUPLICATE_PAYMENT: 5,
  CASH: 6, REFUND: 7, MARGIN: 8, BANK_CHANGE: 9, COLLUSION: 10, BANK_RECON: 11,
};

export const SCENARIO_PATH: Record<Scenario, string> = {
  PROCUREMENT: '/procurement', THREE_WAY: '/three-way-match', DUPLICATE_PAYMENT: '/supplier-payments',
  BANK_CHANGE: '/supplier-payments', COLLUSION: '/supplier-concentration', INVENTORY: '/inventory',
  DISCOUNT: '/sales', REFUND: '/refunds', MARGIN: '/margins', CASH: '/cash', BANK_RECON: '/bank-reconciliation',
};

export const AREAS: { key: Area; label: string; icon: string; text: string; scenarios: Scenario[] }[] = [
  { key: 'PURCHASING', label: 'Purchasing and payables', icon: 'truck', text: 'Prices, invoices, payments and supplier relationships',
    scenarios: ['PROCUREMENT', 'THREE_WAY', 'DUPLICATE_PAYMENT', 'BANK_CHANGE', 'COLLUSION'] },
  { key: 'INVENTORY', label: 'Inventory', icon: 'warehouse', text: 'Stock on the shelf against the records', scenarios: ['INVENTORY'] },
  { key: 'SALES', label: 'Sales and refunds', icon: 'receipt', text: 'Discounts, margins and money given back', scenarios: ['DISCOUNT', 'MARGIN', 'REFUND'] },
  { key: 'CASH', label: 'Cash and bank', icon: 'banknote', text: 'Daily cash, and the bank statement against the books', scenarios: ['CASH', 'BANK_RECON'] },
];

export function areaOf(s: Scenario): Area {
  return AREAS.find((a) => a.scenarios.includes(s))!.key;
}

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrator',
  manager: 'Manager',
  procurement: 'Procurement',
  storekeeper: 'Warehouse',
  sales: 'Sales',
  cashier: 'Cashier',
  accounts: 'Accounts',
};
