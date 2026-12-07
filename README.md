# Sentinel: Financial Fraud Detection System

Fraud detection for an automobile spare parts importer with several branches, warehouses, suppliers, sales staff and cashiers. Every purchase, stock count and invoice is checked against business rules as soon as it is entered. Anything that doesn't add up is flagged, or held until a manager approves it.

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

To reset the database to the demo data, run `npm run seed`.

### Demo accounts

| Username  | Password      | Role                       | Lands on         |
|-----------|---------------|----------------------------|------------------|
| `admin`   | `Admin@123`   | Finance controller (admin) | Overview         |
| `manager` | `Manager@123` | Branch manager             | Overview         |
| `buyer`   | `Buyer@123`   | Procurement officer        | Supplier pricing |
| `store`   | `Store@123`   | Warehouse keeper           | Inventory loss   |
| `sales.a` to `sales.d` | `Sales@123` | Sales staff (Employee A to D) | Sales discounts |

Operational staff only see their own entry screen. Alerts, analytics and the overview are limited to admins and managers, so a suspect never sees the alert about them.

## Implemented scenarios

### 1. Supplier price manipulation
```
Variance % = (Actual price − Normal price) ÷ Normal price × 100
Paid above normal = (Actual − Normal) × Quantity
```
- Flagged for review above **10%**, high risk above **25%**
- A z-score check against earlier purchases of the same part catches prices that are unusual for that part
- Two or more flagged purchases between the **same buyer and supplier** raise a repeat-pattern alert (possible kickback)
- Seeded with the brief's examples: oil filter +4%, brake pads +4.2%, **alternator +51.1%**, fuel pump +4%

### 2. Inventory theft
```
Expected stock = Opening + Purchases − Sales
Stock variance = Expected − Actual
Loss = Variance × Unit cost
```
- Shortfalls above **2%** are flagged, above **10%** high risk; surpluses are logged as recording errors
- Seeded with the brief's example: 100 + 50 − 40 = 110 expected, 95 counted, **15 missing × Rs. 8,000 = Rs. 120,000**

### 3. Unauthorized sales discounts
```
Discount rate = Discount ÷ Original price × 100
```
- Up to **10%** completes normally. Above that the invoice is **held** and can't be completed until a manager approves it
- **Independent approval:** the API refuses an approval from the person who raised the invoice. Rejections need a reason
- Pattern detection: **repeated over-limit discounts to the same customer** (3 or more), and **peer outliers** (average rate 2× or more above other salespeople)
- Seeded with the brief's examples: Employees A, B and D at 5%, **Employee C at 30%** to Kamal Motors (held), plus earlier history that shows C's pattern

Every threshold can be changed on the **Detection rules** page (admin only). All sign-ins, entries, approvals and rule changes are written to an activity log.

## Project layout

```
api/
  server.js     REST endpoints, auth, role checks
  rules.js      fraud rules (pure functions, one section per scenario)
  engine.js     record creation + alert raising (shared by server and seed)
  db.js         JSON file load / atomic save
  seed.js       demo data from the brief
  data/db.json  the database
web/src/app/
  core/         auth, guards, interceptor, API service, models, stores
  shared/       risk gauge, trend chart, chips, pipes
  pages/        login, shell, dashboard, procurement, inventory, sales, approvals, alerts, settings
```

## API

All routes except login need `Authorization: Bearer <token>`.

| Method | Route | Who |
|---|---|---|
| POST | `/api/auth/login` | anyone |
| GET | `/api/dashboard`, `/api/alerts`, `/api/sales/patterns`, `/api/suppliers/risk` | admin, manager |
| GET / POST | `/api/purchases` | POST: admin, manager, procurement |
| GET / POST | `/api/stock-counts` | POST: admin, manager, storekeeper |
| GET / POST | `/api/invoices` | sales see only their own |
| POST | `/api/invoices/:id/decision` | admin, manager (not on their own invoice) |
| PATCH | `/api/alerts/:id` | admin, manager |
| GET / PUT | `/api/settings` | PUT: admin |

## Adding the remaining scenarios

The other fraud categories (supplier, sales, refund, payment, accounting, counterfeit, collusion) fit the same pattern. Add an `evaluateX` / `xAlerts` pair to `rules.js`, an `addX` to `engine.js`, a route in `server.js`, and a page under `web/src/app/pages/`. The alert, dashboard and approval plumbing is shared.

> The JSON file database suits a demo or a single-user pilot. For production, replace `db.js` with a real database; the rest of the API doesn't need to change.
