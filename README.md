# Sentinel: Financial Fraud Detection System

Fraud detection for an automobile spare parts importer with several branches, warehouses, suppliers, sales staff and cashiers. Purchases, supplier invoices, payments, stock counts, sales, refunds, daily cash and the bank statement are checked against business rules as soon as they are entered. Anything that doesn't add up is flagged, or held until a manager approves it. All ten scenarios from the brief are implemented, plus bank reconciliation.

- **Angular 19** (standalone components, signals, new control flow)
- **No server.** All data is stored in the browser's **IndexedDB**
- Login with role-based screens

## Run it

```bash
npm run setup     # installs the Angular app's packages (first time only)
npm start         # http://localhost:4200
```

The first time the app opens it creates the demo data in IndexedDB. There is nothing else to start.

To publish it, run `npm run build` and copy `web/dist/web/browser` to any static host (IIS, Nginx, GitHub Pages, Netlify). Configure the host to serve `index.html` for unknown paths so deep links work.

### Demo accounts

| Username  | Password      | Role                       | Lands on         |
|-----------|---------------|----------------------------|------------------|
| `admin`   | `Admin@123`   | Finance controller (admin) | Overview         |
| `manager` | `Manager@123` | Branch manager, Colombo    | Overview         |
| `manager.kandy`, `manager.galle` | `Manager@123` | Branch managers, Kandy and Galle | Overview |
| `buyer`   | `Buyer@123`   | Procurement officer        | Supplier pricing |
| `buyer2`  | `Buyer@123`   | Procurement officer, Kandy (scenario 10) | Supplier pricing |
| `store`   | `Store@123`   | Warehouse keeper           | Stock and returns |
| `accounts` | `Accounts@123` | Accounts payable | Supplier payments |
| `cash.colombo`, `cash.kandy`, `cash.galle` | `Cash@123` | Cashiers | Cash reconciliation |
| `sales.a` to `sales.d` | `Sales@123` | Sales staff (Employee A to D) | Sales discounts |

Operational staff only see their own screens. Alerts, analytics and the overview are limited to admins and managers.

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

| 11 | Bank reconciliation | Bank reconciliation | Admin uploads the bank statement (CSV or Excel .xlsx). Credits are matched to cashiers' deposits, debits to supplier payments. Flags money out with no record, held or rejected payments that left the bank, suppliers paid twice, payments to an account that isn't the supplier's, and deposits recorded but missing from the bank. | The sample statement has five planted problems, including Rs. 185,000 paid to an individual and Kandy's 4 Dec deposit missing |

### Approval options

Under **Detection rules → Approvals** (admin), all off by default:

- **Every sales invoice needs branch manager approval.** Off: only discounts above the limit are held.
- **Supplier invoices need branch manager approval before payment.** Off: invoices that pass the three-way match are cleared straight away. Blocked invoices always wait for a manager, who can pay only the part received at the order price, override and pay in full (reason and confirmation required), or reject.
- **Only the manager of the same branch can approve.** Administrators can always approve.

### Uploading a bank statement

Bank reconciliation → Upload statement. The file can be CSV (comma, semicolon or tab separated) or Excel .xlsx; old .xls files need saving as CSV or .xlsx first. The app finds the heading row and guesses the columns (date, description, reference, debit and credit or one signed amount, balance) and the date format; check them in the preview before importing. Use **Sample statement** to download a ready-made file to try.

Every threshold can be changed on the **Detection rules** page (admin only). All sign-ins, entries, approvals and rule changes are written to an activity log.

## How data is stored

- Data lives in an IndexedDB database called `sentinel`, in one object store `kv` with three records: `db` (the whole application database), `session` (who is signed in, for 8 hours) and `prefs` (light or dark theme).
- IndexedDB is asynchronous, so the app loads the data once before the first screen appears, works from memory, and writes each change back in the background, in order. If a write ever fails, a message says the change was not saved.
- Other open tabs are told about changes and reload the data.
- The app asks the browser to keep the data persistently so it is not cleared under storage pressure. Browsers allow hundreds of MB or more; the demo data is under 100 KB.
- Data saved by older versions (in localStorage, or an older layout) is moved over and upgraded automatically the first time the new version opens, and the old localStorage copy is then removed.
- Passwords are stored as salted SHA-256 hashes, not plain text.
- **Detection rules → Data in this browser** lets an admin download a JSON backup, restore one, or reset to the demo data.

**Limits of browser storage**

- Each browser on each computer has its own separate copy. Users on different PCs do not see each other's entries; for the demo, everyone signs in on the same browser.
- Clearing the site's browsing data deletes everything, so download a backup first.
- Anyone with access to the browser can edit the data in DevTools (Application → IndexedDB), so the controls (approval limits, independent approval, role checks) show how the system works but cannot be enforced. For real use, move `web/src/app/data/` behind a server or a hosted database with access rules.

## Project layout

```
web/src/app/
  data/               the back end, running in the browser
    local-store.ts    loads and saves the database in IndexedDB; moves old localStorage data; backup, restore, reset; password hashing
    local-api.ts      every operation: validation, role checks, independent-approval rules
    rules.ts          fraud rules for scenarios 1-3
    rules-ext.ts      fraud rules for scenarios 4-10
    bank-file.ts      reads CSV and .xlsx statements; column detection, dates, amounts
    bank-recon.ts     bank reconciliation rules (scenario 11) and the sample statement
    engine.ts         creates records and raises or refreshes alerts
    seed.ts           demo data from the brief
  core/
    api.service.ts    what the screens call; wraps local-api.ts in Observables
    auth.service.ts   sign-in and the session
    models.ts         types shared by screens and data layer
  shared/             risk gauge, trend chart, chips, pipes
  pages/              one folder per screen
```

Screens only talk to `ApiService`. To move to a real back end later, replace its method bodies with `HttpClient` calls; the screens stay the same.

## Troubleshooting

- **"This browser does not allow the app to store data"**: storage is blocked for the site (some private modes or site settings). Allow it and reload.
- **"Not saved"** message: the browser refused a write (usually storage full). Download a backup, then reset the demo data.
- **Data looks wrong or out of date**: Detection rules → Reset demo data, or in DevTools → Application → IndexedDB delete the `sentinel` database and reload.
- To inspect the data: DevTools → Application → IndexedDB → `sentinel` → `kv`.

## Adding more scenarios

Add an `evaluateX` / `xAlerts` pair to `rules-ext.ts`, an `addX` to `engine.ts`, a method in `local-api.ts` and `api.service.ts`, a page under `pages/`, and the scenario in `AREAS` in `local-api.ts` and `core/models.ts`. Alerts, the overview and approvals are shared.
