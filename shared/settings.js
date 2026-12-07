// Store settings and their defaults. The database has the same defaults in
// public.default_settings() (supabase/migrations/0003); a test keeps them in sync.
export const DEFAULT_SETTINGS = {
  store_name: 'My Store',
  business_type: 'other',
  address: '',
  phone: '',
  tin: '',
  currency: '₱',
  tax_enabled: true,   // off: no VAT/tax on new sales (not VAT-registered)
  tax_name: 'VAT',
  tax_rate: 12,
  tax_inclusive: true,
  receipt_header: '',
  receipt_footer: 'Thank you! Come again.',
  payment_types: ['Cash', 'Card', 'GCash', 'Maya'],
  order_types: ['Dine in', 'Take out', 'Delivery'],
  require_shift: true,
  loyalty_percent: 0,
  // HR / payroll
  pay_frequency: 'semi-monthly',
  grace_minutes: 10,
  break_minutes: 60,
  ot_multiplier: 1.25,
  ot_min_minutes: 30,
  count_early_in: false,
  ph_statutory: true,
  face_threshold: 0.5,
  require_photo: true,
};

export const withDefaults = (data) => ({ ...DEFAULT_SETTINGS, ...(data || {}) });

/** The tax rate in force for new sales (0 when VAT/tax is turned off). */
export const taxRate = (s) => (s?.tax_enabled === false ? 0 : Number(s?.tax_rate || 0));
/** Show a VAT line on a receipt/total: VAT is on, or the sale carried some (made before it was turned off). */
export const showTax = (s, taxTotal) => taxRate(s) > 0 || Number(taxTotal || 0) !== 0;
/** "VAT 12% (incl.)" */
export const taxLabel = (s, incl = ' (incl.)') => `${s.tax_name || 'VAT'}${taxRate(s) > 0 ? ` ${s.tax_rate}%` : ''}${s.tax_inclusive ? incl : ''}`;
