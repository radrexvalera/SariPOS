# SariPOS

Point of sale, face-recognition time clock and payroll for any business that sells from a product list or menu: food stalls, cafés, restaurants, retail and sari-sari stores, salons.

It is a cloud app: a React web app hosted on **Netlify**, with data, logins and photos in **Supabase**. It runs on any phone, tablet or computer with a browser, and one deployment serves many stores (for example, every stall in a food park).

## Features

**Many stores, one landlord**
- The landlord console (`/landlord`) adds stores, suspends them, resets a forgotten owner PIN, and shows each store's net sales, tickets, refunds and percentage rent for any date range.
- Each store's menu, staff, sales, time clock and payroll are kept apart by row-level security in the database. A tenant can never read or change another store's data.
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
| Landlord | Email and password. The **first account ever created** becomes the landlord. | Landlord console: all stores, rent, owner PINs, store links |
| Store owner | Email and password, with the email the landlord entered for the store | Everything in their store, including payroll, settings and devices |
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
4. In **Authentication → URL Configuration**, set **Site URL** to your Netlify address (e.g. `https://saripos.netlify.app`) and add `https://saripos.netlify.app/**` to **Redirect URLs**. Confirmation and password-reset emails link back there.
5. Optional but recommended for real use: set up custom SMTP (**Authentication → Emails**). Supabase's built-in email is limited to a few messages per hour.

### 2. Netlify

1. Push this folder to a Git repository and import it in Netlify (or run `npx netlify deploy`). `netlify.toml` already has the build settings.
2. In **Site configuration → Environment variables**, add:
   - `VITE_SUPABASE_URL`: your project URL (Supabase: **Project Settings → API**)
   - `VITE_SUPABASE_ANON_KEY`: the **anon public** key

   Never put the `service_role` key in Netlify or in any `VITE_` variable. It bypasses all security rules.
3. Deploy, then open the site.

### 3. First use

1. Open the site and choose **Owner or landlord? Sign in with email**, then **Create your account**. The first account becomes the landlord.
2. In the landlord console, **Add store**: name, type, owner's name, **owner's email**, the owner's first PIN, and the rent percentage.
3. The store's QR code appears. Scan it with the tenant's phone (or send them the link). The phone is now linked to that store; log in with the PIN.
4. Tell the owner to open the site, choose **Sign in with email → Create your account** with the email you entered. After they confirm it, they have full access to their store. In **Settings → Devices** they see the QR code for more devices and can unlink lost phones.

## Receipt printers

SariPOS sends raw ESC/POS to the printer, so generic 58mm/80mm thermal printers work without drivers. Set it up in **Printer setup**; each device remembers its own choice:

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

- Every action goes through Supabase, so the register needs internet. Sales carry an ID made on the device, so a sale retried after a dropped connection is saved only once. Offline selling is not built yet.
- Face recognition uses face-api.js in the browser. It has no liveness check, so someone could hold up a photo of a coworker. Every punch photo is kept so managers can review it. Camera access needs HTTPS (Netlify provides it).
- Statutory tables are in `shared/payroll.js`. Update them when SSS, PhilHealth, Pag-IBIG or BIR change their rates.
- Not included yet: holiday and rest-day premiums, night differential, leave management, split payments, kitchen display, offline mode, BIR-accredited receipts.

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
  pages/           Welcome (link a device), Account (email sign-in), Login (PIN), TimeClock
  pages/landlord/  landlord console
  pages/pos/       register, receipts, shift, my time card
  pages/admin/     dashboard, items, inventory, employees, attendance, payroll, settings and devices
tests/db/          database tests (Vitest + PGlite)
netlify.toml       Netlify build, single-page routing and caching
```
