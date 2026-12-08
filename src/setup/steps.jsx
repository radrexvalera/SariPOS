// The setup guide's steps, from sign-up to a running store.
// done(p, ctx): ticks itself from the store's data (p = setup_progress() in
// 0015_setup_guide.sql). Steps without done() are ticked by hand ("manual")
// or when the owner opens the page ("visit"). Optional steps can be skipped.

const printerChosen = () => { try { return Boolean(localStorage.getItem('saripos_printer')); } catch { return false; } };

export const SECTIONS = [
  { id: 'store', title: 'Your store' },
  { id: 'menu', title: 'Your menu' },
  { id: 'team', title: 'Your team and devices' },
  { id: 'sell', title: 'Start selling' },
  { id: 'hris', title: 'Time clock and payroll', hris: true },
  { id: 'live', title: 'Go live' },
];

export const STEPS = [
  {
    id: 'details', section: 'store', title: 'Add your store details', to: '/admin/settings',
    blurb: 'Name, address and contact number, printed on every receipt.',
    how: [
      <>Under <b>Business</b>, check the business name, then add your address and phone number.</>,
      <>Add your <b>TIN / Tax ID</b> if you have one.</>,
      <>Under <b>Receipt</b>, add header and footer text, e.g. a thank-you message.</>,
      <>Tap <b>Save changes</b> at the top.</>,
    ],
    done: (p) => p.details,
  },
  {
    id: 'taxes', section: 'store', title: 'Choose VAT and payment methods', to: '/admin/settings', manual: true,
    blurb: 'Turn VAT on only if your business is VAT-registered.',
    how: [
      <>Under <b>Register</b>, turn <b>Charge VAT</b> on if you are VAT-registered (12%, included in prices). Leave it off if not.</>,
      <>Check the <b>payment methods</b> you accept, e.g. Cash, GCash, Maya, Card.</>,
      <>Check the <b>order types</b>, e.g. Dine in, Take out, Delivery.</>,
      <>Tap <b>Save changes</b>, then mark this step done.</>,
    ],
  },
  {
    id: 'categories', section: 'menu', title: 'Create your categories', to: '/admin/categories',
    blurb: 'Groups like Coffee, Pastries or Drinks keep the register tidy.',
    how: [
      <>Tap <b>Add category</b> and type a name, e.g. “Coffee”.</>,
      <>Pick a colour so it is easy to spot at the register.</>,
      <>Add one for each group of things you sell.</>,
    ],
    done: (p) => p.categories > 0,
  },
  {
    id: 'items', section: 'menu', title: 'Add the things you sell', to: '/admin/items',
    blurb: 'Your menu or products with prices. Started with the sample menu? Edit it to match yours.',
    how: [
      <>Tap <b>Add item</b>. Enter the name, price and category.</>,
      <>Add a <b>cost</b> to see your profit in the sales dashboard (optional).</>,
      <>Turn on <b>track stock</b> for things you count, like bottled drinks.</>,
      <>Add a photo if you like; the register shows initials without one.</>,
    ],
    done: (p) => p.items > 0,
  },
  {
    id: 'extras', section: 'menu', title: 'Add options and deals', to: '/admin/modifiers', optional: true,
    blurb: 'Sizes, add-ons like extra shot, and discounts like senior/PWD.',
    how: [
      <>In <b>Modifiers</b>, make a group such as “Size” (Small, Medium, Large) with the extra price of each.</>,
      <>Open an item and attach the modifier groups it uses.</>,
      <>In <b>Deals & discounts</b>, add discounts such as Senior/PWD 20% or a bundle deal.</>,
    ],
    done: (p) => p.modifiers > 0 || p.discounts > 0,
  },
  {
    id: 'employees', section: 'team', title: 'Add your staff', to: '/admin/employees',
    blurb: 'Each person gets a PIN to open the register and to clock in.',
    how: [
      <>Tap <b>Add employee</b>, enter their name and choose a role: <b>Cashier</b> sells, <b>Manager</b> can also edit the menu and see reports.</>,
      <>Give each person their own <b>PIN</b> (4–8 digits) and tell it to them privately.</>,
      <>You use your own PIN too: it is the one you chose when you signed up.</>,
    ],
    done: (p) => p.employees > 0,
  },
  {
    id: 'devices', section: 'team', title: 'Link the phones and tablets at your counter', to: '/admin/settings#devices',
    blurb: 'The register runs on the store’s phones or tablets, even with weak signal.',
    how: [
      <>Scroll down to <b>Devices</b> in Settings. You will see the store’s <b>QR code</b> and link.</>,
      <>On the counter phone or tablet, scan the QR code with the camera (or open the link) and tap <b>Link this device</b>.</>,
      <>Install it: in Chrome tap <b>⋮ → Add to Home screen</b>; on iPhone tap <b>Share → Add to Home Screen</b>.</>,
      <>Staff then log in on that device with their PIN. Keep the QR code private: anyone with it can link a device.</>,
    ],
    done: (p) => p.devices > 0,
  },
  {
    id: 'printer', section: 'team', title: 'Connect a receipt printer', to: '/printer', optional: true,
    blurb: 'Bluetooth thermal printers work from Android phones. Do this on each counter device.',
    how: [
      <>Turn on the printer and pair it in the phone’s Bluetooth settings if needed.</>,
      <>Choose how to print: <b>Bluetooth</b> (Chrome on Android), the <b>RawBT</b> app, or the browser’s print dialog.</>,
      <>Choose the paper width (58 or 80 mm), then tap <b>Print test page</b>.</>,
      <>No printer? Skip this: receipts can still be shown on screen.</>,
    ],
    done: () => printerChosen(),
  },
  {
    id: 'first_sale', section: 'sell', title: 'Open a shift and make a test sale', to: '/',
    blurb: 'Try the register once before your first customer.',
    how: [
      <>Enter the cash in the drawer and tap <b>Open shift</b>.</>,
      <>Tap items to add them to the ticket, then tap <b>Charge</b>.</>,
      <>Choose the payment type, enter the amount received and tap <b>Complete sale</b>.</>,
      <>Only a test? Refund it later from <b>Receipts</b> so it doesn’t count.</>,
    ],
    done: (p) => p.sales > 0,
  },
  {
    id: 'close_shift', section: 'sell', title: 'Close the shift and count the drawer', to: '/shift',
    blurb: 'At the end of each day, the shift report shows what the drawer should have.',
    how: [
      <>Record any cash taken out or added during the day with <b>Pay in / Pay out</b>.</>,
      <>Count the cash, enter it and tap <b>Close shift</b>.</>,
      <>The report shows sales by payment type and any shortage or overage. Print or keep it.</>,
    ],
    done: (p) => p.closed_shifts > 0,
  },
  {
    id: 'dashboard', section: 'sell', title: 'Look at your sales dashboard', to: '/admin', visit: true,
    blurb: 'Sales, best sellers, busy hours and VAT, compared with the period before.',
    how: [
      <>Pick a period: Today, This week, This month or your own dates.</>,
      <>See your best sellers, sales by category, payment and cashier.</>,
      <>Open <b>Shift history</b> to check each day’s drawer.</>,
    ],
  },
  {
    id: 'schedules', section: 'hris', title: 'Set work schedules and pay rates', to: '/admin/employees', hris: true,
    blurb: 'Used to compute lateness, overtime and pay.',
    how: [
      <>Open each employee and set their <b>schedule</b> (start and end time) and <b>work days</b>.</>,
      <>Set the <b>pay rate</b>: per day or per month.</>,
      <>Add their SSS, PhilHealth, Pag-IBIG and TIN numbers if you will use government deductions.</>,
    ],
    done: (p) => p.rates > 0,
  },
  {
    id: 'faces', section: 'hris', title: 'Enroll faces for the time clock', to: '/admin/employees', hris: true,
    blurb: 'Staff clock in by looking at the camera. A PIN works too.',
    how: [
      <>Open an employee and, under <b>Face</b>, tap <b>Start</b>.</>,
      <>Have them look at the camera in good light while it takes a few samples.</>,
      <>Repeat for everyone who will use the time clock.</>,
    ],
    done: (p) => p.faces > 0,
  },
  {
    id: 'timeclock', section: 'hris', title: 'Set up the time clock', to: '/timeclock', external: true, hris: true,
    blurb: 'Put a tablet or phone near the entrance, open the Time Clock and leave it there.',
    how: [
      <>On a linked device, open the menu and tap <b>Open Time Clock</b>.</>,
      <>Allow the camera. Each person looks at the camera (or uses their PIN) to clock in and out.</>,
      <>It works without signal: punches are saved and uploaded later.</>,
      <>Check punches and photos under <b>Attendance</b>.</>,
    ],
    done: (p) => p.attendance > 0,
  },
  {
    id: 'payroll_settings', section: 'hris', title: 'Check payroll settings', to: '/admin/settings', manual: true, hris: true,
    blurb: 'Pay period, grace period, overtime and government deductions.',
    how: [
      <>Under <b>Time clock & attendance</b>, set the grace period and break length.</>,
      <>Under <b>Payroll</b>, choose the default pay frequency (e.g. twice a month) and the overtime rate.</>,
      <>Turn on <b>Philippine statutory deductions</b> only if you deduct SSS, PhilHealth, Pag-IBIG and withholding tax. It is off for new stores.</>,
      <>Tap <b>Save changes</b>, then mark this step done.</>,
    ],
  },
  {
    id: 'payroll', section: 'hris', title: 'Run your first payroll', to: '/admin/payroll', hris: true,
    blurb: 'Pay is computed from the time clock. You can adjust before finalizing.',
    how: [
      <>Tap <b>New payroll run</b> and choose the pay period.</>,
      <>Review each person’s days, hours, late minutes and overtime.</>,
      <>Add cash advances or other deductions, then <b>Finalize</b> and print payslips.</>,
    ],
    done: (p) => p.payroll_runs > 0,
  },
  {
    id: 'plan', section: 'live', title: 'Choose your plan and pay', to: '/subscription',
    blurb: 'Keep your store running after the free trial.',
    how: [
      <>Check your plan: <b>POS</b>, or <b>POS + HRIS</b> for the time clock and payroll.</>,
      <>Follow the payment instructions and send your reference number.</>,
      <>Your store stays open once the payment is recorded.</>,
    ],
    done: (p, ctx) => ['active', 'free'].includes(ctx.subscription?.status),
  },
];

/** The steps for this store, with their status. */
export function stepsFor({ progress, hris, subscription }) {
  const done = new Set(progress?.done || []);
  return STEPS.filter((s) => hris || !s.hris).map((s) => {
    const auto = progress && s.done ? s.done(progress, { subscription }) : false;
    return { ...s, complete: auto || done.has(s.id), skipped: !auto && done.has(s.id) && s.optional };
  });
}
