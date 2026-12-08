# SarapPOS

Point of sale, face-recognition time clock and payroll for any business that sells from a product list or menu: food stalls, cafés, restaurants, retail and sari-sari stores, salons.

It is a subscription (SaaS) cloud app: a React web app hosted on **Netlify**, with data, logins and photos in **Supabase**. It runs on any phone, tablet or computer with a browser. One deployment serves every store that subscribes.

## Features

**Subscriptions**
- Business owners sign up themselves at the site: email, then store name, type, their PIN and a plan. Every new store starts with a free trial (14 days by default).
- Plans have a monthly price. Two to start: **POS** (₱599: register, back office, inventory, customers, staff PINs) and **POS + HRIS** (₱799: also the face time clock, attendance and payroll). A plan without HRIS hides those screens, and the database refuses punches, face enrollment, attendance and payroll for that store. The plan decides the features even for stores marked "never bill"; that switch only stops billing.
- Payments are recorded by hand for now (GCash, bank transfer, cash): the platform admin records each one, which extends the store's paid-until date.
- After the trial or paid period ends there is a grace period (7 days by default) with a "payment due" banner. Then the store is blocked: the database refuses its sales, time clock and back office until it pays. Its data is kept, and the owner can still sign in to see how to pay.
- The owner's **Subscription** page shows the plan, status, payment instructions and payment history.

**Platform console** (`/platform`, for the platform admin)
- Stores: every store's plan, subscription status, net sales and last sale for any date range. Add a store for someone, change its plan, trial end or paid-until date, mark it "never bill", suspend it, reset the owner PIN, show its link and QR code.
- Payments: record and delete payments; total collected for any date range.
- Plans: name, monthly price, description, whether HRIS is included; which plan new sign-ups get by default.
- Settings: trial length, grace period, whether sign-ups are open, currency, time zone, and the payment instructions owners see.

**Many stores, kept apart**
- Each store's menu, staff, sales, time clock and payroll are kept apart by row-level security in the database. A store can never read or change another store's data.
- Each store has a private **link and QR code** (`/join/XXXXX-XXXXX`). Scanning it links a phone or tablet to that store. Staff then log in on it with their PIN. Owners can make a new link at any time; this stops the old one.

**POS (register)**
- Item grid with categories, search and barcode-scanner support (scan, then Enter)
- Variants (sizes) and modifier groups (milk, add-ons, sugar level), each required or optional, single or multiple choice
- Line notes, ticket discounts, VAT inclusive or exclusive, multiple payment methods with change calculation
- Bundle deals (mix and match), for example "any 3 skewers for ₱100". They are applied automatically, and the register shows an "add 1 more" hint. The database prices every sale again from the menu, so a modified browser cannot change prices.
- Phone-friendly register: 3-column item grid, quantity badges on tiles, full-screen ticket
- Open tickets (park orders per table or customer), order types (dine in, take out, delivery)
- Customers with visit history and optional loyalty points
- 58/80mm receipts, receipt history, full or partial refunds with restock
- Shifts with cash float, pay in/out, expected vs. counted cash and a printed shift report

**Back office**
- Sales dashboard: net sales, profit, by hour/day/item/category/payment/employee, CSV export
- Items (image or color tile, cost and margin, SKU, barcode), categories, modifiers, discounts, deals
- Inventory: receive stock, record losses, stock counts, low-stock alerts, adjustment history

**HRIS**
- Time clock (`/timeclock`): face recognition clocks people in and out, with a PIN fallback. Every punch saves a photo in private storage.
- Face enrollment per employee (3 samples). Face signatures are stored and matched inside the database and can never be read back by any app user.
- Employee profiles: roles (staff, cashier, manager, owner), schedule, work days, government IDs
- Attendance with late, undertime and overtime, photo review, manual corrections (logged) and CSV export

**Payroll**
- Hourly, daily or monthly pay; weekly, bi-weekly, semi-monthly or monthly periods
- Late, undertime and absence deductions, overtime (configurable rate and minimum), non-taxable allowances
- Philippine statutory deductions (2025 rates): SSS, PhilHealth, Pag-IBIG and TRAIN withholding tax, plus the employer share. Can be switched off outside the Philippines.
- Draft → adjust (bonuses, cash advances) → finalize (then locked); printable payslips; CSV export

## How people sign in

| Who | How | Can do |
|-----|-----|--------|
| Platform admin | Email and password. The **first account ever created** becomes the platform admin. | Platform console: all stores, subscriptions, payments, plans, owner PINs, store links |
| Store owner | Email and password. Signing up creates their store; or the admin adds a store with their email, and it is theirs when they sign up with that email. | Everything in their store, including payroll, settings, devices and the subscription |
| Staff on a linked device | 4–8 digit PIN on a phone or tablet linked by the store's QR code | Cashier: register, receipts, shift, customers, own time card. Manager: also back office, inventory, employees, attendance, refunds. |
| Anyone at the time clock | Face or PIN on a linked device | Clock in and out |

An owner who logs in with a PIN on a shared device gets manager access only. Payroll, settings and devices need the owner's email login, so a PIN seen over someone's shoulder cannot open them. Staff with the role "staff" can only use the time clock.

Wrong PINs are limited to 8 tries, then PIN entry on that device is locked for 5 minutes.

## Set up (once)

### 1. Supabase

1. Create a project at [supabase.com](https://supabase.com) (the free plan is enough to start). Pick the Singapore region for the Philippines.
2. Push the database:
   ```
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
   This creates the tables, security rules, functions and the private `photos` bucket from `supabase/migrations/`.
3. In **Authentication → Sign In / Providers**:
   - Turn on **Allow anonymous sign-ins**. Linked phones and tablets use them; a device does nothing until it is linked with a store's QR code.
   - Keep **Email** on, with **Confirm email** on.
4. In **Authentication → URL Configuration**, set **Site URL** to your Netlify address (e.g. `https://sarappos.netlify.app`) and add `https://sarappos.netlify.app/**` to **Redirect URLs**. Confirmation and password-reset emails link back there.
5. Set up custom SMTP (**Authentication → Emails**) before opening sign-ups. Every new owner must confirm their email, and Supabase's built-in email sends only a few messages per hour.

### 2. Netlify

1. Push this folder to a Git repository and import it in Netlify (or run `npx netlify deploy`). `netlify.toml` already has the build settings.
2. In **Site configuration → Environment variables**, add:
   - `VITE_SUPABASE_URL`: your project URL (Supabase: **Project Settings → API**)
   - `VITE_SUPABASE_ANON_KEY`: the **anon public** key

   Never put the `service_role` key in Netlify or in any `VITE_` variable. It bypasses all security rules.
3. Deploy, then open the site.

### 3. First use

1. Open the site, choose **Owner sign-in**, then **Create your account**. The first account becomes the platform admin and opens the platform console.
2. Check **Plans** (POS ₱599 and POS + HRIS ₱799 to start). In **Settings**, write the payment instructions owners will see (for example your GCash number) and check the trial and grace lengths.
3. Owners now sign up on their own with **Start a free trial**. To set up a store for someone instead, use **Add store** with the owner's email; it becomes theirs when they sign up with that email.
4. To link a phone or tablet, scan the store's QR code (owner: **Settings → Devices**; admin: the store in the platform console) or open its link. Staff then log in with their PIN.
5. When an owner pays, open the store in the platform console and **Record payment**. Their paid-until date moves forward by the months paid.

## Receipt printers

SarapPOS sends raw ESC/POS to the printer, so generic 58mm/80mm thermal printers work without drivers. Set it up in **Printer setup**; each device remembers its own choice:

- **Bluetooth printer (direct):** Chrome or Edge on Android, Windows or Mac connects to a Bluetooth LE printer.
- **RawBT app (Android):** for classic-Bluetooth printers paired with an Android phone or tablet. Most cheap 58mm printers work this way.
- **Browser print dialog:** for printers with a driver installed, and AirPrint printers on iPhone and iPad (iOS browsers cannot use Bluetooth printers directly).

Options: automatic printing after each sale, and opening a cash drawer plugged into the printer's RJ11 port on cash sales.

## Developing

```
npm install                 # also copies the face-recognition models into public/models
npx supabase start          # local Supabase in Docker (API on http://127.0.0.1:58321)
cp .env.example .env.local  # then paste the local URL and anon key that "supabase start" prints
npm run dev                 # http://localhost:5173
npm test                    # database tests: real migrations in PGlite, no Docker needed
```

The local stack uses ports 583xx (see `supabase/config.toml`), so it can run next to other local Supabase projects. Locally, email confirmation is off and anonymous sign-ins are on.

Database changes go in a new file in `supabase/migrations/` (never edit one that has been pushed). Then run `npm test` and `npx supabase db push`.

## Notes and limits

- **Works with weak or no signal (the register).** The app installs itself on the phone (service worker), so it opens without signal. The menu, the logged-in user and the shift are kept on the phone. Sales, pay in/out and shift open/close are saved on the phone first and uploaded in order when there is signal (`src/offline/`, `sync_sale` / `sync_shift` in `0011_offline.sql`); each has an ID made on the phone, so a retry never doubles anything. The green/amber pill shows Online / Offline and how many uploads are waiting; tap it to upload now or retry.
  - Receipt numbers are made on the phone: `<4 letters of the device>-<number>`, e.g. `553E-0012`.
  - The server keeps the prices the phone charged (a price change reaches a phone the next time it has signal).
  - PIN login without signal works for anyone who logged in on that phone with signal in the last 30 days (PINs are stored hashed, locked for 5 minutes after 8 wrong tries).
  - Each phone has its own shift and cash drawer.
  - Needs signal: the first use of a phone, back office, refunds, open tickets, customers, reports.
- **Time clock without signal.** The time clock saves the punch on the device (time, photo, and the face data or PIN) and uploads it later through `sync_punch` (`0014_offline_punch.sql`). The server matches the face or PIN then, and clocks the person in or out at the time of the punch. Face recognition needs signal once on a device, to download its models. A punch the server cannot place (face not recognised, wrong PIN, clashes with other punches, older than 14 days) is kept under Attendance → Offline punches to check, with its photo.
- **Setup guide.** Owners get a checklist (Store → Setup guide, `/setup`) that walks a new store from sign-up to its first sale, shift report and payroll. A floating panel shows each step's instructions on the page where it is done; most steps tick themselves from the store's data (`setup_progress` in `0015_setup_guide.sql`), the rest are ticked by hand. It opens by itself for a store with no sales yet. Philippine payroll deductions are off by default for new stores.
- Face recognition uses face-api.js in the browser. It has no liveness check, so someone could hold up a photo of a coworker. Every punch photo is kept so managers can review it. Camera access needs HTTPS (Netlify provides it).
- Statutory tables are in `shared/payroll.js`. Update them when SSS, PhilHealth, Pag-IBIG or BIR change their rates.
- Not included yet: holiday and rest-day premiums, night differential, leave management, split payments, kitchen display, BIR-accredited receipts.

## Project layout

```
supabase/
  migrations/      database: tables, row-level security, functions (RPCs), storage bucket
  config.toml      local Supabase settings
shared/            pure JavaScript used by the app and the tests: bundle deals, payroll, ESC/POS, settings
src/
  lib/supabase.js  the two Supabase clients (linked device / email account)
  api.js           maps the pages' requests to Supabase queries and RPCs; payroll is computed here
  context.jsx      who is signed in: device, PIN, or email account
  pages/           Welcome (link a device), Account (email sign-in), CreateStore (sign-up), Subscription, Login (PIN), TimeClock
  pages/platform/  platform console
  pages/pos/       register, receipts, shift, my time card
  pages/admin/     dashboard, items, inventory, employees, attendance, payroll, settings and devices
tests/db/          database tests (Vitest + PGlite)
netlify.toml       Netlify build, single-page routing and caching
```
