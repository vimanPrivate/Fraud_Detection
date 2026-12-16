// @ts-nocheck
// Ported unchanged from the former Node API: plain functions over the in-browser
// database object. The typed boundary is local-api.ts.
// Demo data: users, master data and the ten fraud
// scenarios from the brief.
import * as engine from './engine';
import { collusionAlerts } from './rules-ext';

/** Kandy and Galle branch managers (added in schema 2; also used by the migration). */
export const BRANCH_MANAGERS = [
  { id: 'U014', username: 'manager.kandy', name: 'Sanjeewa Wickramasinghe', role: 'manager', title: 'Branch Manager, Kandy', branchId: 'B02' },
  { id: 'U015', username: 'manager.galle', name: 'Nirosha Abeysekara', role: 'manager', title: 'Branch Manager, Galle', branchId: 'B03' },
];

/** Builds the demo database. Passwords are left as plain text in `passwordPlain`
 *  and hashed by the store before anything is saved. */
export function buildSeed() {
const data = {
  meta: { company: 'Lanka Auto Spares (Pvt) Ltd', currency: 'LKR', seededAt: new Date().toISOString(), schema: 2 },
  settings: {
    procurement: { warnVariancePct: 10, highVariancePct: 25, zScoreLimit: 3, repeatSupplierCount: 2 },
    inventory: { tolerancePct: 2, highVariancePct: 10 },
    discount: { approvalLimitPct: 10, highDiscountPct: 20, repeatCustomerCount: 3, peerOutlierRatio: 2 },
    threeWay: { priceTolerancePct: 2 },
    payments: { duplicateWindowDays: 90, fuzzyMaxDistance: 2, bankChangeHoldDays: 30 },
    cash: { toleranceLkr: 1000, highVarianceLkr: 20000, repeatShortageCount: 3 },
    refunds: { maxRefundRatePct: 5, peerOutlierRatio: 3 },
    margin: { Engine: 15, Brakes: 12, Electrical: 12, 'Fuel system': 12, Suspension: 12, Cooling: 12, Transmission: 12, default: 12 },
    collusion: { concentrationPct: 70, minOrders: 8, premiumPct: 2 },
    approvals: { allSalesInvoices: false, supplierInvoices: false, sameBranchOnly: false },
    bank: { dateWindowDays: 3, amountToleranceLkr: 0, bankChargeMaxLkr: 5000 },
  },
  users: [
    { id: 'U001', username: 'admin', name: 'Dilani Fernando', role: 'admin', title: 'Finance Controller', branchId: 'B01' },
    { id: 'U002', username: 'manager', name: 'Ruwan Jayasinghe', role: 'manager', title: 'Branch Manager, Colombo', branchId: 'B01' },
    { id: 'U003', username: 'buyer', name: 'Chamara Silva', role: 'procurement', title: 'Procurement Officer', branchId: 'B01' },
    { id: 'U004', username: 'store', name: 'Sunil Bandara', role: 'storekeeper', title: 'Warehouse Keeper', branchId: 'B01' },
    { id: 'U005', username: 'sales.a', name: 'Nimal Perera', code: 'Employee A', role: 'sales', title: 'Sales Representative', branchId: 'B01' },
    { id: 'U006', username: 'sales.b', name: 'Ishara Gunawardena', code: 'Employee B', role: 'sales', title: 'Sales Representative, returns desk', branchId: 'B01', handlesReturns: true },
    { id: 'U007', username: 'sales.c', name: 'Kasun Rathnayake', code: 'Employee C', role: 'sales', title: 'Sales Representative', branchId: 'B02' },
    { id: 'U008', username: 'sales.d', name: 'Tharindu Wijesekara', code: 'Employee D', role: 'sales', title: 'Sales Representative', branchId: 'B03' },
    { id: 'U009', username: 'buyer2', name: 'Dinesh Karunaratne', role: 'procurement', title: 'Procurement Officer', branchId: 'B02', phone: '077 441 2875' },
    { id: 'U010', username: 'cash.colombo', name: 'Priyanka Herath', role: 'cashier', title: 'Cashier', branchId: 'B01' },
    { id: 'U011', username: 'cash.kandy', name: 'Ruwini Senanayake', role: 'cashier', title: 'Cashier', branchId: 'B02' },
    { id: 'U012', username: 'cash.galle', name: 'Asanka Dias', role: 'cashier', title: 'Cashier', branchId: 'B03' },
    { id: 'U013', username: 'accounts', name: 'Malini Rajapaksha', role: 'accounts', title: 'Accounts Payable Officer', branchId: 'B01' },
    ...BRANCH_MANAGERS.map((u) => ({ ...u })),
  ],
  branches: [
    { id: 'B01', name: 'Colombo' },
    { id: 'B02', name: 'Kandy' },
    { id: 'B03', name: 'Galle' },
  ],
  warehouses: [
    { id: 'W01', name: 'Colombo Central', branchId: 'B01' },
    { id: 'W02', name: 'Kandy Depot', branchId: 'B02' },
  ],
  suppliers: [
    { id: 'S01', name: 'Lanka Auto Imports (Pvt) Ltd', short: 'Supplier A', country: 'Sri Lanka', contact: { name: 'Roshan Perera', phone: '0774412875', email: 'accounts@lankaautoimports.lk' }, exclusiveParts: [] },
    { id: 'S02', name: 'Asia Parts Trading', short: 'Supplier B', country: 'Singapore', contact: { name: 'Mei Lin Tan', phone: '+65 6123 4410', email: 'ar@asiaparts.sg' }, exclusiveParts: [] },
    { id: 'S03', name: 'Prime Motor Components', country: 'Japan', contact: { name: 'Kenji Mori', phone: '+81 3 5555 0192', email: 'export@primemotor.jp' }, exclusiveParts: ['P009', 'P012'] },
    { id: 'S04', name: 'Eastern Spares & Co', country: 'India', contact: { name: 'Arun Mehta', phone: '+91 22 4000 7781', email: 'billing@easternspares.in' }, exclusiveParts: [] },
    { id: 'S05', name: 'XYZ Auto Imports', country: 'Sri Lanka', contact: { name: 'Nuwan Fonseka', phone: '0112 558 900', email: 'finance@xyzauto.lk' }, exclusiveParts: [] },
  ],
  parts: [
    { id: 'P001', sku: 'OF-1102', name: 'Oil filter', category: 'Engine', normalPrice: 2500, sellingPrice: 3500 },
    { id: 'P002', sku: 'BP-2210', name: 'Brake pads', category: 'Brakes', normalPrice: 12000, sellingPrice: 15000 },
    { id: 'P003', sku: 'AL-4500', name: 'Alternator', category: 'Electrical', normalPrice: 45000, sellingPrice: 60000 },
    { id: 'P004', sku: 'FP-2500', name: 'Fuel pump', category: 'Fuel system', normalPrice: 25000, sellingPrice: 32000 },
    { id: 'P005', sku: 'SP-0680', name: 'Spark plug set', category: 'Engine', normalPrice: 6800, sellingPrice: 9000 },
    { id: 'P006', sku: 'SA-1850', name: 'Shock absorber', category: 'Suspension', normalPrice: 18500, sellingPrice: 24000 },
    { id: 'P007', sku: 'TB-0800', name: 'Timing belt kit', category: 'Engine', normalPrice: 8000, sellingPrice: 11000 },
    { id: 'P008', sku: 'RD-3200', name: 'Radiator', category: 'Cooling', normalPrice: 32000, sellingPrice: 40000 },
    { id: 'P009', sku: 'CK-3800', name: 'Clutch kit', category: 'Transmission', normalPrice: 38000, sellingPrice: 50000 },
    { id: 'P010', sku: 'HL-2100', name: 'Headlamp assembly', category: 'Electrical', normalPrice: 21000, sellingPrice: 26000 },
    { id: 'P011', sku: 'AF-0500', name: 'Air filter', category: 'Engine', normalPrice: 5000, sellingPrice: 6800 },
    { id: 'P012', sku: 'GB-1500', name: 'Gearbox', category: 'Transmission', normalPrice: 150000, sellingPrice: 195000 },
  ],
  purchases: [],
  receipts: [],
  supplierInvoices: [],
  payments: [],
  quotations: [],
  stockCounts: [],
  stockReturns: [],
  bankStatements: [],
  invoices: [],
  refunds: [],
  cashUps: [],
  alerts: [],
  auditLog: [],
};

data.users.forEach((u) => {
  const pw =
    { admin: 'Admin@123', manager: 'Manager@123', 'manager.kandy': 'Manager@123', 'manager.galle': 'Manager@123', buyer: 'Buyer@123', buyer2: 'Buyer@123', store: 'Store@123', accounts: 'Accounts@123' }[u.username] ||
    (u.role === 'cashier' ? 'Cash@123' : 'Sales@123');
  u.passwordPlain = pw;
});

const banks = { S01: ['Commercial Bank', '1002 3344 5566'], S02: ['DBS Singapore', '0721 99812 004'], S03: ['MUFG Tokyo', '3310 2280 776'], S04: ['HDFC Mumbai', '5010 0034 8821'], S05: ['Hatton National Bank', '0091 2200 4417'] };
data.suppliers.forEach((s) => {
  s.bank = { bankName: banks[s.id][0], accountNo: banks[s.id][1], changedAt: '2025-06-01T09:00:00.000Z', changedBy: 'U001', verified: true, verifiedAt: '2025-06-02T09:00:00.000Z', verifiedBy: 'U002', verificationMethod: 'Phone call to registered number', previous: null };
});

const ts = (d, h = 10) => `${d}T${String(h).padStart(2, '0')}:15:00.000Z`;

/* ---------- Scenario 1: purchases (history first, then the brief's 4 rows) ---------- */
const purchaseHistory = [
  ['2026-10-03', 'P001', 'S01', 200, 2480], ['2026-10-05', 'P002', 'S03', 40, 11900], ['2026-10-09', 'P003', 'S03', 10, 45200],
  ['2026-10-12', 'P004', 'S02', 15, 24800], ['2026-10-15', 'P005', 'S01', 60, 6750], ['2026-10-18', 'P006', 'S02', 30, 18600],
  ['2026-10-22', 'P007', 'S01', 80, 8000], ['2026-10-26', 'P008', 'S03', 12, 31800], ['2026-10-29', 'P009', 'S02', 10, 38200],
  ['2026-11-02', 'P001', 'S02', 150, 2520], ['2026-11-04', 'P003', 'S02', 8, 44800], ['2026-11-07', 'P010', 'S03', 20, 21100],
  ['2026-11-11', 'P002', 'S01', 50, 12100], ['2026-11-14', 'P004', 'S03', 12, 25200], ['2026-11-18', 'P006', 'S01', 25, 18400],
  ['2026-11-20', 'P008', 'S04', 6, 42300], // +32% from Eastern Spares - early sign
  ['2026-11-24', 'P009', 'S03', 8, 37900], ['2026-11-27', 'P007', 'S02', 50, 8050],
  // Brief, scenario 1
  ['2026-12-02', 'P001', 'S01', 300, 2600], ['2026-12-03', 'P002', 'S03', 40, 12500],
  ['2026-12-04', 'P003', 'S04', 10, 68000], ['2026-12-05', 'P004', 'S02', 15, 26000],
];
purchaseHistory.forEach(([date, partId, supplierId, qty, unitPrice], i) =>
  engine.addPurchase(data, { date, partId, supplierId, qty, unitPrice, branchId: 'B01', buyerId: 'U003', approvedBy: 'U002', skipCollusion: true }, ts(date, 9 + (i % 6)))
);

/* ---------- Scenario 10: Dinesh sends 85% of orders to Supplier A ---------- */
// 17 of 20 orders to Lanka Auto Imports (S01), a few % above other suppliers,
// most approved by himself, and cheaper quotations passed over.
const dinesh = [
  ['2026-10-06', 'P001', 'S01', 120, 2600, 'U009'], ['2026-10-10', 'P005', 'S01', 40, 7050, 'U009'], ['2026-10-14', 'P007', 'S01', 40, 8300, 'U002'],
  ['2026-10-17', 'P002', 'S03', 20, 12000, 'U002'], ['2026-10-21', 'P006', 'S01', 16, 19200, 'U009'], ['2026-10-24', 'P010', 'S01', 10, 21800, 'U009'],
  ['2026-10-28', 'P001', 'S01', 150, 2610, 'U009'], ['2026-10-31', 'P002', 'S01', 24, 12450, 'U002'], ['2026-11-04', 'P005', 'S01', 30, 7080, 'U009'],
  ['2026-11-08', 'P007', 'S01', 50, 8320, 'U009'], ['2026-11-12', 'P009', 'S03', 6, 38000, 'U002'], ['2026-11-15', 'P006', 'S01', 20, 19150, 'U009'],
  ['2026-11-19', 'P001', 'S01', 140, 2590, 'U002'], ['2026-11-22', 'P010', 'S01', 12, 21750, 'U009'], ['2026-11-26', 'P002', 'S01', 30, 12480, 'U009'],
  ['2026-11-29', 'P005', 'S01', 36, 7060, 'U002'], ['2026-12-01', 'P004', 'S02', 8, 25000, 'U002'], ['2026-12-03', 'P007', 'S01', 45, 8290, 'U009'],
  ['2026-12-04', 'P006', 'S01', 18, 19180, 'U009'], ['2026-12-05', 'P001', 'S01', 160, 2620, 'U002'],
];
dinesh.forEach(([date, partId, supplierId, qty, unitPrice, approvedBy], i) =>
  engine.addPurchase(data, { date, partId, supplierId, qty, unitPrice, branchId: 'B02', buyerId: 'U009', approvedBy, skipCollusion: true }, ts(date, 8 + (i % 5)))
);
const rfq = [
  ['2026-10-05', 'P001', 120, { S01: 2600, S02: 2480, S03: 2510 }, 'S01', 'Faster delivery'],
  ['2026-10-20', 'P006', 16, { S01: 19200, S02: 18450 }, 'S01', 'Preferred supplier'],
  ['2026-10-27', 'P001', 150, { S01: 2610, S02: 2500 }, 'S01', ''],
  ['2026-11-07', 'P007', 50, { S01: 8320, S02: 8010, S03: 8050 }, 'S01', 'Better quality'],
  ['2026-11-21', 'P010', 12, { S01: 21750, S03: 21050 }, 'S01', 'Preferred supplier'],
  ['2026-11-25', 'P002', 30, { S01: 12480, S03: 11950 }, 'S01', ''],
  ['2026-11-11', 'P009', 6, { S03: 38000, S02: 39100 }, 'S03', 'Lowest price'],
];
rfq.forEach(([date, partId, qty, quotes, sel, reason], i) =>
  data.quotations.push({
    id: `RFQ-${String(i + 1).padStart(4, '0')}`, date, buyerId: 'U009', partId, qty,
    quotes: Object.entries(quotes).map(([supplierId, unitPrice]) => ({ supplierId, unitPrice })),
    selectedSupplierId: sel, reason, createdAt: ts(date, 7),
  })
);
engine.raiseAlerts(data, collusionAlerts(data), ts('2026-12-05', 15));

/* ---------- Scenario 4: three-way matching ---------- */
const po = (partId, qty, unitPrice) => data.purchases.find((p) => p.partId === partId && p.qty === qty && p.unitPrice === unitPrice).id;
const { record: airPo } = engine.addPurchase(
  data, { date: '2026-11-28', partId: 'P011', supplierId: 'S02', qty: 100, unitPrice: 5000, branchId: 'B01', buyerId: 'U003', approvedBy: 'U002', skipCollusion: true }, ts('2026-11-28', 9)
);
[
  [po('P001', 300, 2600), 300, '2026-12-03'], [po('P002', 40, 12500), 40, '2026-12-04'], [po('P003', 10, 68000), 10, '2026-12-05'],
  [po('P004', 15, 26000), 15, '2026-12-06'], [airPo.id, 80, '2026-12-02'],
].forEach(([purchaseId, receivedQty, date]) => engine.addReceipt(data, { purchaseId, receivedQty, date, receivedBy: 'U004' }, ts(date, 8)));
[
  [po('P001', 300, 2600), 'LAI-1190', 300, 2600, '2026-12-04'],
  [po('P002', 40, 12500), 'PMC-0883', 40, 12500, '2026-12-05'],
  [po('P003', 10, 68000), 'ESC-3301', 10, 68000, '2026-12-05'],
  [airPo.id, 'APT-77812', 100, 5000, '2026-12-04'], // brief: billed 100, received 80 -> Rs. 100,000
].forEach(([purchaseId, invoiceNo, invoicedQty, unitPrice, invoiceDate]) =>
  engine.addSupplierInvoice(data, { purchaseId, invoiceNo, invoicedQty, unitPrice, invoiceDate, enteredBy: 'U013' }, ts(invoiceDate, 11))
);

/* ---------- Scenarios 5 + 9: supplier payments ---------- */
[
  ['S03', 'PMC-0790', '2026-11-10', 480000, '2026-11-20', 'PAID'],
  ['S01', 'LAI-1102', '2026-11-12', 312000, '2026-11-24', 'PAID'],
  ['S01', 'INV-1001', '2026-11-25', 250000, '2026-12-01', 'PAID'], // brief: Supplier A
  ['S02', 'INV-2001', '2026-11-26', 150000, '2026-12-02', 'PAID'], // brief: Supplier B
  ['S01', 'INV-1001', '2026-11-25', 250000, '2026-12-03'],         // brief: same invoice again
  ['S02', 'INV 2010', '2026-11-26', 150000, '2026-12-05'],         // fuzzy: looks like INV-2001
  ['S03', 'PMC-0883', '2026-12-05', 500000, '2026-12-06'],
].forEach(([supplierId, invoiceNo, invoiceDate, amount, paymentDate, status]) =>
  engine.addPayment(data, { supplierId, invoiceNo, invoiceDate, amount, paymentDate, status, requestedBy: 'U013' }, ts(paymentDate, 10))
);
// Scenario 9: XYZ Auto Imports' bank account changed on 1 Dec, payment requested on 2 Dec.
engine.changeBank(data, 'S05', { bankName: 'Seylan Bank', accountNo: '0450 7781 2290', requestChannel: 'Email' }, 'U013', ts('2026-12-01', 6));
engine.addPayment(data, { supplierId: 'S05', invoiceNo: 'XYZ-5520', invoiceDate: '2026-11-30', amount: 2500000, paymentDate: '2026-12-02', requestedBy: 'U013' }, ts('2026-12-02', 9));

/* ---------- Scenario 2: stock counts ---------- */
const counts = [
  ['2026-11-30', 'W01', 'P001', 420, 150, 380, 190],
  ['2026-11-30', 'W01', 'P002', 60, 50, 52, 58],
  ['2026-11-30', 'W02', 'P006', 40, 25, 21, 44],  // balances
  ['2026-11-30', 'W02', 'P010', 18, 20, 12, 25],  // 1 missing of 26 -> 3.8% medium
  ['2026-12-06', 'W01', 'P003', 12, 10, 9, 13],
  ['2026-12-06', 'W01', 'P007', 100, 50, 40, 95], // Brief, scenario 2: 15 missing x 8,000
  ['2026-12-06', 'W02', 'P005', 35, 0, 15, 22],   // surplus of 2 -> recording error
];
counts.forEach(([date, warehouseId, partId, opening, purchases, sales, actual], i) =>
  engine.addStockCount(data, { date, warehouseId, partId, opening, purchases, sales, actual, countedBy: 'U004' }, ts(date, 16 + (i % 3)))
);

/* ---------- Scenario 3: invoices ---------- */
// [date, salesperson, customer, items[[part, qty]], discount, approve?]
const invoices = [
  ['2026-11-03', 'U005', 'City Auto Garage', [['P002', 4]], 3000],
  ['2026-11-05', 'U006', 'Metro Cab Services', [['P001', 20], ['P005', 2]], 2400],
  ['2026-11-07', 'U007', 'Kamal Motors', [['P003', 1], ['P004', 1]], 16500, true], // 17.9%
  ['2026-11-10', 'U008', 'Ruhuna Transport', [['P006', 2]], 2000],
  ['2026-11-13', 'U005', 'Lakeside Auto Care', [['P008', 1], ['P001', 4]], 2700],
  ['2026-11-16', 'U007', 'Hill Country Motors', [['P007', 3]], 1650],
  ['2026-11-19', 'U007', 'Kamal Motors', [['P009', 1], ['P002', 2]], 17600, true], // 22%
  ['2026-11-21', 'U006', 'City Auto Garage', [['P010', 2]], 2600],
  ['2026-11-25', 'U008', 'Metro Cab Services', [['P004', 2]], 3200],
  ['2026-11-28', 'U007', 'Kamal Motors', [['P008', 2]], 20000, true], // 25%
  // Brief, scenario 3
  ['2026-12-05', 'U005', 'Lakeside Auto Care', [['P003', 1], ['P008', 1]], 5000],  // 100,000 / 5%
  ['2026-12-05', 'U006', 'Metro Cab Services', [['P003', 2]], 6000],               // 120,000 / 5%
  ['2026-12-06', 'U008', 'Ruhuna Transport', [['P008', 2]], 4000],                 //  80,000 / 5%
  ['2026-12-06', 'U007', 'Kamal Motors', [['P009', 2]], 30000],                    // 100,000 / 30% -> held
  // Scenario 8
  ['2026-12-04', 'U005', 'Lakeside Auto Care', [['P010', 1, 19000]], 0, false, { type: 'CLEARANCE', reference: 'CLR-2026-11 discontinued model' }],
  ['2026-12-06', 'U006', 'City Auto Garage', [['P012', 1, 100000]], 0],           // gearbox sold Rs. 50,000 below cost
  ['2026-12-06', 'U005', 'City Auto Garage', [['P001', 10], ['P002', 4]], 0],
];
const parts = Object.fromEntries(data.parts.map((p) => [p.id, p]));
const salesBranch = { U005: 'B01', U006: 'B01', U007: 'B02', U008: 'B03' };
invoices.forEach(([date, sp, customer, items, discount, approve, priceException], i) => {
  const { record } = engine.addInvoice(
    data,
    {
      date,
      salespersonId: sp,
      branchId: salesBranch[sp],
      customer,
      items: items.map(([partId, qty, price]) => ({ partId, qty, unitPrice: price ?? parts[partId].sellingPrice })),
      discount,
      priceException,
      discountReason: discount / items.reduce((a, [p, q]) => a + parts[p].sellingPrice * q, 0) > 0.1 ? 'Loyal customer' : '',
    },
    ts(date, 11 + (i % 5))
  );
  if (approve) {
    record.status = 'APPROVED';
    record.approval = { by: 'U002', at: ts(date, 17), decision: 'APPROVED', note: 'Approved by phone' };
  }
});

/* ---------- Scenario 6: daily cash reconciliation ---------- */
const cashiers = [['U010', 'B01', 620000], ['U011', 'B02', 410000], ['U012', 'B03', 500000]];
const daysList = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
const shortBy = { 'U012|2026-12-02': 2500, 'U012|2026-12-04': 3000, 'U012|2026-12-06': 40000, 'U011|2026-12-03': 300 };
daysList.forEach((date, d) =>
  cashiers.forEach(([cashierId, branchId, base], c) => {
    const isBrief = cashierId === 'U012' && date === '2026-12-06';
    const sales = isBrief ? 500000 : Math.round((base * (0.85 + ((d * 7 + c * 3) % 10) / 30)) / 100) * 100;
    const credit = isBrief ? 100000 : Math.round(sales * 0.18 / 100) * 100;
    const card = isBrief ? 150000 : Math.round(sales * 0.31 / 100) * 100;
    const qr = isBrief ? 50000 : Math.round(sales * 0.09 / 100) * 100;
    const expenses = isBrief ? 0 : (d + c) % 3 === 0 ? 3500 : 0;
    const refunds = isBrief ? 0 : (d + c) % 4 === 1 ? 3325 : 0;
    const float = 25000;
    const expected = float + sales - credit - card - qr - expenses - refunds - float;
    engine.addCashUp(data, {
      date, branchId, cashierId, openingFloat: float, recordedSales: sales, creditSales: credit, cardPayments: card, qrPayments: qr,
      cashExpenses: expenses, cashRefunds: refunds, cashHeldOnSite: float, deposited: expected - (shortBy[`${cashierId}|${date}`] || 0),
    }, ts(date, 13));
  })
);

/* ---------- Scenario 7: customer returns + refunds ---------- */
[
  ['2026-11-15', 'INV-0005', 'P001', 1], ['2026-11-12', 'INV-0002', 'P001', 2], ['2026-11-27', 'INV-0004', 'P006', 1],
].forEach(([date, invoiceNumber, partId, qty]) => engine.addStockReturn(data, { date, invoiceNumber, partId, qty, receivedBy: 'U004' }, ts(date, 9)));
const approved = (by, date) => ({ by, at: ts(date, 14), decision: 'APPROVED', note: '' });
[
  ['2026-11-15', 'U005', 'INV-0005', 'Lakeside Auto Care', 'P001', 1, 3325, 'RN-0001', 'Wrong size', 'U002'],
  ['2026-11-12', 'U006', 'INV-0002', 'Metro Cab Services', 'P001', 2, 6809, 'RN-0002', 'Damaged in transit', 'U002'],
  // Employee D: unusually high refunds, approving his own
  ['2026-11-27', 'U008', 'INV-0004', 'Ruhuna Transport', 'P006', 1, 23000, 'RN-0003', 'Customer changed mind', 'U008'],
  ['2026-12-01', 'U008', 'INV-0013', 'Ruhuna Transport', 'P008', 1, 38000, '', 'Faulty', 'U008'],
  ['2026-12-03', 'U008', 'INV-0099', 'Hill Country Motors', 'P004', 1, 32000, '', 'Faulty', 'U008'],
  ['2026-12-05', 'U008', 'INV-0009', 'City Auto Garage', 'P004', 1, 30400, '', 'Not needed'],
].forEach(([date, processedBy, invoiceNumber, customer, partId, qty, amount, returnNoteNo, reason, approver]) =>
  engine.addRefund(data, {
    date, processedBy, invoiceNumber, customer, partId, qty, amount, returnNoteNo, reason,
    approval: approver ? approved(approver, date) : null,
  }, ts(date, 12))
);

// Alerts for already-closed history get a realistic status.
data.alerts
  .filter((a) => a.createdAt < '2026-11-25' && a.severity !== 'high' && !a.key.startsWith('PEER'))
  .forEach((a) => (a.status = 'RESOLVED'));

engine.audit(data, 'U001', 'SEED', 'Database created with demo data', new Date().toISOString());

return data;
}
