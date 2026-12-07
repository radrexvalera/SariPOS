// Store settings and their defaults. The database has the same defaults in
// public.default_settings() (supabase/migrations/0003); a test keeps them in sync.
export const DEFAULT_SETTINGS = {
  store_name: 'My Store',
  business_type: 'other',
  address: '',
  phone: '',
  tin: '',
  currency: '₱',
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
