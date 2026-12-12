# Sentinel: Financial Fraud Detection System

Fraud detection for an automobile spare parts importer with several branches, warehouses, suppliers, sales staff and cashiers. Purchases, supplier invoices, payments, stock counts, sales, refunds and daily cash are checked against business rules as soon as they are entered. Anything that doesn't add up is flagged, or held until a manager approves it. All ten scenarios from the brief are implemented.

- **Frontend:** Angular 19 (standalone components, signals, new control flow), in `web/`
- **Backend:** Node + Express, in `api/`
- **Database:** a single JSON file, `api/data/db.json`
- **Auth:** username and password (bcrypt), JWT, role-based access

## Run it

```bash
npm run setup     # installs root, api and web dependencies
npm start         # API on :3000 and Angular on :4200
```

Open http://localhost:4200. The Angular dev server proxies `/api` to port 3000 (`web/proxy.conf.json`).

To reset the database to the demo data, run `npm run seed`. If `api/data/db.json` is missing, the API creates it on first start.

### Troubleshooting

- **Login fails with "Cannot reach the API on port 3000"**, or the browser console shows `500` on `/api/auth/login`: the Angular app is running but the API isn't. Run `npm start` in the project root (starts both), or `npm start` in `api/` in a second terminal. Check http://localhost:3000/api/health.
- **"Port 3000 is already in use"**: another API instance is still running. Close it, or start with a different port and update `web/proxy.conf.json`.
- Any other API error is printed in the API terminal with the request that caused it.

### Demo accounts

| Username  | Password      | Role                       | Lands on         |
|-----------|---------------|----------------------------|------------------|
| `admin`   | `Admin@123`   | Finance controller (admin) | Overview         |
| `manager` | `Manager@123` | Branch manager             | Overview         |
| `buyer`   | `Buyer@123`   | Procurement officer        | Supplier pricing |
| `store`   | `Store@123`   | Warehouse keeper           | Inventory loss   |
| `buyer2`  | `Buyer@123`   | Procurement officer, Kandy (scenario 10) | Supplier pricing |
| `accounts` | `Accounts@123` | Accounts payable | Supplier payments |
| `cash.colombo`, `cash.kandy`, `cash.galle` | `Cash@123` | Cashiers | Cash reconciliation |
| `sales.a` to `sales.d` | `Sales@123` | Sales staff (Employee A to D) | Sales discounts |

Operational staff only see their own entry screen. Alerts, analytics and the overview are limited to admins and managers, so a suspect never sees the alert about them.

## Implemented scenarios

The overview groups the ten scenarios into four areas: purchasing and payables, inventory, sales and refunds, and cash.

| # | Scenario | Page | What the system does | Seeded example from the brief |
|---|---|---|---|---|
| 1 | Supplier price manipulation | Supplier pricing | Variance % = (actual − normal) ÷ normal × 100. Review above 10%, high risk above 25%. Unusual prices for a part (z-score). Repeat overpricing by one buyer with one supplier. | Alternator Rs. 68,000 vs Rs. 45,000 (+51.1%) |
| 2 | Inventory theft | Stock and returns | Expected = opening + purchases − sales; variance = expected − actual; loss = variance × cost | 110 expected, 95 counted, 15 × Rs. 8,000 = Rs. 120,000 |
| 3 | Unauthorized discounts | Sales discounts, Approvals | Above 10% the invoice is held until a manager other than the salesperson approves. Repeat discounts to one customer; peer outliers. | Employee C, 30% to Kamal Motors |
| 4 | Fake supplier invoices | Three-way match | Purchase order vs goods received note vs supplier invoice. Billing beyond what arrived, or above the PO price, blocks payment. | Billed 100 air filters, 80 received: Rs. 100,000 stopped |
| 5 | Duplicate supplier payments | Supplier payments, Approvals | Compares supplier, invoice number, amount and dates. Normalises numbers (`inv 1001` = `INV-1001`) and fuzzy-matches near misses (edit distance ≤ 2, same amount). | Supplier A INV-1001 Rs. 250,000 paid 1 Dec, requested again 3 Dec |
| 6 | Cash theft by cashiers | Cash reconciliation | Daily per cashier: float + sales − credit − card − LANKAQR − approved expenses − cash refunds − cash kept on site = expected; variance = expected − deposited. Repeated shortages flagged. | Galle: expected Rs. 200,000, deposited Rs. 160,000, Rs. 40,000 short |
| 7 | Fake customer refunds | Refunds, Approvals | Six checks: invoice exists, customer matches, item was bought, warehouse return note exists, amount ≤ what was paid, approved by someone else. Refund rate vs own sales, with an allowance for the returns desk. | Employee D: refunds = 67.5% of own sales, refunds on a non-existent invoice, self-approved |
| 8 | Selling below cost | Margins | Gross profit = price − cost; margin = profit ÷ revenue × 100, after discount. Alert below the category minimum. Approved clearance sales and promotions are exceptions. | Gearbox cost Rs. 150,000 sold for Rs. 100,000 (−Rs. 50,000) |
| 9 | Supplier bank account changes | Supplier payments | A changed account puts that supplier's payments on hold. Release only after someone else verifies through contact details already on file (not the change request's email). | XYZ Auto Imports changed 1 Dec, Rs. 2,500,000 requested 2 Dec, held |
| 10 | Employee–supplier collusion | Supplier concentration | Per buyer: share of orders to one supplier, price premium vs other suppliers, cheaper quotes passed over, self-approved orders, shared contact details. Exclusive distribution agreements lower the risk. | Dinesh sends 85% of orders to Supplier A |

Every threshold can be changed on the **Detection rules** page (admin only). All sign-ins, entries, approvals and rule changes are written to an activity log.

## Project layout

```
api/
  server.js     REST endpoints, auth, role checks
  rules.js      fraud rules for scenarios 1-3 (pure functions)
  rules-ext.js  fraud rules for scenarios 4-10
  engine.js     record creation + alert raising (shared by server and seed)
  db.js         JSON file load / atomic save
  seed.js       demo data from the brief
  data/db.json  the database
web/src/app/
  core/         auth, guards, interceptor, API service, models, stores
  shared/       risk gauge, trend chart, chips, pipes
  pages/        one folder per screen: dashboard, procurement, three-way, payments,
                collusion, inventory, sales, margins, refunds, cash, approvals, alerts, settings
```

## API

All routes except login need `Authorization: Bearer <token>`. The main ones:

| Area | Routes |
|---|---|
| Auth | `POST /api/auth/login` |
| Overview | `GET /api/dashboard`, `GET /api/alerts`, `PATCH /api/alerts/:id` |
| Scenario 1 | `GET/POST /api/purchases`, `GET /api/suppliers/risk` |
| Scenario 2 | `GET/POST /api/stock-counts`, `GET/POST /api/stock-returns` |
| Scenario 3 | `GET/POST /api/invoices`, `POST /api/invoices/:id/decision`, `GET /api/sales/patterns` |
| Scenario 4 | `GET /api/three-way`, `POST /api/receipts`, `POST /api/supplier-invoices` (+ `/preview`) |
| Scenarios 5, 9 | `GET/POST /api/payments` (+ `/preview`), `POST /api/payments/:id/decision`, `GET /api/suppliers`, `PUT /api/suppliers/:id/bank`, `POST /api/suppliers/:id/bank/verify` |
| Scenario 6 | `GET/POST /api/cash-ups` |
| Scenario 7 | `GET/POST /api/refunds` (+ `/preview`), `POST /api/refunds/:id/decision`, `GET /api/refunds/patterns` |
| Scenario 8 | `GET /api/margins` |
| Scenario 10 | `GET /api/collusion`, `POST /api/quotations` |
| Settings | `GET/PUT /api/settings`, `GET /api/audit` |

Every decision route refuses a decision from the person who raised the record.

## Adding more scenarios

New checks (for example counterfeit parts or accounting manipulation) follow the same pattern: an `evaluateX` / `xAlerts` pair in `rules-ext.js`, an `addX` in `engine.js`, a route in `server.js`, a page under `web/src/app/pages/`, and the scenario added to `AREAS` in `server.js` and `web/src/app/core/models.ts`. Alerts, the overview and approvals are shared.

> The JSON file database suits a demo or a single-user pilot. For production, replace `db.js` with a real database; the rest of the API doesn't need to change.
