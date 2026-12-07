-- VAT on/off, and more for the sales dashboard.
--  * settings.tax_enabled (default true): off = no VAT/tax on new sales, for
--    stores that are not VAT-registered. The rate is kept for when it is
--    turned back on. The register (shared/sale.js) and create_sale agree;
--    sync_sale keeps what the phone charged.
--  * report_summary: by_order_type, and taxed_sales (sales that carried VAT,
--    without the VAT).

create or replace function public.default_settings()
returns jsonb language sql immutable set search_path = public as $$
  select '{
    "store_name": "My Store", "business_type": "other", "address": "", "phone": "", "tin": "",
    "currency": "₱", "tax_name": "VAT", "tax_enabled": true, "tax_rate": 12, "tax_inclusive": true,
    "receipt_header": "", "receipt_footer": "Thank you! Come again.",
    "payment_types": ["Cash", "Card", "GCash", "Maya"], "order_types": ["Dine in", "Take out", "Delivery"],
    "require_shift": true, "loyalty_percent": 0,
    "pay_frequency": "semi-monthly", "grace_minutes": 10, "break_minutes": 60, "ot_multiplier": 1.25,
    "ot_min_minutes": 30, "count_early_in": false, "ph_statutory": true,
    "face_threshold": 0.5, "require_photo": true
  }'::jsonb;
$$;

create or replace function public.create_sale(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(1);
  v_settings jsonb := public.settings_of(v_store);
  v_id uuid := coalesce(nullif(p ->> 'id', '')::uuid, gen_random_uuid());
  v_shift public.shifts;
  v_x jsonb;
  v_item public.items;
  v_var public.item_variants;
  v_opt public.modifier_options;
  v_mid text;
  v_qty numeric;
  v_unit numeric;
  v_cost numeric;
  v_base numeric;
  v_mods jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_subtotal numeric;
  v_discounts jsonb;
  v_after numeric;
  v_disc public.discounts;
  v_did text;
  v_discount_total numeric;
  v_net numeric;
  -- No VAT/tax when the store turned it off (e.g. not VAT-registered).
  v_rate numeric := case when coalesce((v_settings ->> 'tax_enabled')::boolean, true)
                         then coalesce((v_settings ->> 'tax_rate')::numeric, 0) / 100 else 0 end;
  v_tax numeric;
  v_total numeric;
  v_payment text := coalesce(nullif(p ->> 'payment_type', ''), 'Cash');
  v_paid numeric;
  v_customer public.customers;
  v_points numeric := 0;
  v_cost_total numeric;
  v_n integer := 0;
begin
  if exists (select 1 from public.sales where id = v_id) then
    if exists (select 1 from public.sales where id = v_id and store_id = v_store) then
      return public.get_sale(v_id);  -- retry of a sale that already went through
    end if;
    raise exception 'Duplicate sale id';
  end if;
  v_shift := public.open_shift_of(v_store);
  if coalesce((v_settings ->> 'require_shift')::boolean, true) and v_shift.id is null then
    raise exception 'Open a shift before making sales';
  end if;

  for v_x in select x from jsonb_array_elements(coalesce(p -> 'lines', '[]')) x loop
    select * into v_item from public.items where id = nullif(v_x ->> 'item_id', '')::uuid and store_id = v_store;
    if v_item.id is null then raise exception 'An item in the cart no longer exists'; end if;
    v_qty := nullif(v_x ->> 'qty', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Invalid quantity for %', v_item.name; end if;
    v_unit := v_item.price; v_cost := v_item.cost; v_var := null;
    if nullif(v_x ->> 'variant_id', '') is not null then
      select * into v_var from public.item_variants where id = (v_x ->> 'variant_id')::uuid and item_id = v_item.id;
      if v_var.id is null then raise exception 'Size/variant for % no longer exists', v_item.name; end if;
      v_unit := v_var.price; v_cost := v_var.cost;
    end if;
    v_base := v_unit;
    v_mods := '[]'::jsonb;
    for v_mid in select jsonb_array_elements_text(coalesce(v_x -> 'modifier_ids', '[]')) loop
      select * into v_opt from public.modifier_options where id = v_mid::uuid and store_id = v_store;
      if v_opt.id is not null then
        v_mods := v_mods || jsonb_build_object('id', v_opt.id, 'name', v_opt.name, 'price', v_opt.price);
        v_unit := v_unit + v_opt.price;
      end if;
    end loop;
    v_lines := v_lines || jsonb_build_object(
      'item_id', v_item.id, 'category_id', v_item.category_id, 'track_stock', v_item.track_stock,
      'variant_id', v_var.id, 'variant_name', v_var.name, 'name', v_item.name, 'modifiers', v_mods,
      'note', nullif(v_x ->> 'note', ''), 'qty', v_qty, 'base_price', v_base,
      'unit_price', round(v_unit, 2), 'unit_cost', v_cost, 'line_total', round(v_unit * v_qty, 2));
  end loop;
  if jsonb_array_length(v_lines) = 0 then raise exception 'The cart is empty'; end if;

  select round(sum((l ->> 'line_total')::numeric), 2), round(sum((l ->> 'unit_cost')::numeric * (l ->> 'qty')::numeric), 2)
    into v_subtotal, v_cost_total from jsonb_array_elements(v_lines) l;

  -- Bundle deals apply automatically; ticket discounts then apply to what is left.
  v_discounts := public.apply_deals(v_store, v_lines);
  v_after := v_subtotal - coalesce((select sum((d ->> 'amount')::numeric) from jsonb_array_elements(v_discounts) d), 0);
  for v_did in select jsonb_array_elements_text(coalesce(p -> 'discount_ids', '[]')) loop
    select * into v_disc from public.discounts where id = v_did::uuid and store_id = v_store and active;
    continue when v_disc.id is null;
    v_discounts := v_discounts || jsonb_build_object('id', v_disc.id, 'name', v_disc.name, 'type', v_disc.type, 'value', v_disc.value,
      'amount', round(case when v_disc.type = 'percent' then v_after * v_disc.value / 100 else v_disc.value end, 2));
  end loop;
  v_discount_total := round(least(v_subtotal, coalesce((select sum((d ->> 'amount')::numeric) from jsonb_array_elements(v_discounts) d), 0)), 2);
  v_net := v_subtotal - v_discount_total;
  if coalesce((v_settings ->> 'tax_inclusive')::boolean, true) then
    v_total := round(v_net, 2);
    v_tax := round(v_net - v_net / (1 + v_rate), 2);
  else
    v_tax := round(v_net * v_rate, 2);
    v_total := round(v_net + v_tax, 2);
  end if;

  v_paid := coalesce(nullif(p ->> 'amount_paid', '')::numeric, v_total);
  if lower(v_payment) <> 'cash' then v_paid := v_total; end if;
  if v_paid + 0.001 < v_total then raise exception 'Amount paid is less than the total'; end if;

  if nullif(p ->> 'customer_id', '') is not null then
    select * into v_customer from public.customers where id = (p ->> 'customer_id')::uuid and store_id = v_store;
    if v_customer.id is not null then
      v_points := round(v_total * coalesce((v_settings ->> 'loyalty_percent')::numeric, 0) / 100, 2);
    end if;
  end if;

  insert into public.sales (id, store_id, receipt_no, kind, shift_id, employee_id, customer_id, order_type, subtotal, discount_total, discounts,
    tax_total, total, cost_total, payment_type, amount_paid, change_due, points_earned, note)
  values (v_id, v_store, public.next_receipt_no(v_store), 'sale', v_shift.id, public.app_employee(), v_customer.id, nullif(p ->> 'order_type', ''),
    v_subtotal, v_discount_total, v_discounts, v_tax, v_total, v_cost_total, v_payment, round(v_paid, 2), round(v_paid - v_total, 2),
    v_points, nullif(p ->> 'note', ''));

  for v_x in select x from jsonb_array_elements(v_lines) x loop
    v_n := v_n + 1;
    insert into public.sale_items (store_id, sale_id, line_no, item_id, variant_id, category_id, name, variant_name, modifiers, note, qty, unit_price, unit_cost, line_total)
    values (v_store, v_id, v_n, (v_x ->> 'item_id')::uuid, nullif(v_x ->> 'variant_id', '')::uuid, nullif(v_x ->> 'category_id', '')::uuid,
      v_x ->> 'name', v_x ->> 'variant_name', v_x -> 'modifiers', v_x ->> 'note', (v_x ->> 'qty')::numeric,
      (v_x ->> 'unit_price')::numeric, (v_x ->> 'unit_cost')::numeric, (v_x ->> 'line_total')::numeric);
    if (v_x ->> 'track_stock')::boolean then
      update public.items set stock = stock - (v_x ->> 'qty')::numeric where id = (v_x ->> 'item_id')::uuid;
    end if;
  end loop;
  if v_customer.id is not null and v_points <> 0 then
    update public.customers set points = points + v_points where id = v_customer.id;
  end if;
  if nullif(p ->> 'ticket_id', '') is not null then
    delete from public.open_tickets where id = (p ->> 'ticket_id')::uuid and store_id = v_store;
  end if;
  return public.get_sale(v_id);
end;
$$;

create or replace function public.report_summary(p_from timestamptz, p_to timestamptz, p_tz integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_totals jsonb;
begin

  select jsonb_build_object(
      'gross', round(coalesce(sum(case when kind = 'sale' then subtotal end), 0), 2),
      'refunds', round(coalesce(sum(case when kind = 'refund' then -subtotal end), 0), 2),
      'discounts', round(coalesce(sum(discount_total), 0), 2),
      'taxes', round(coalesce(sum(tax_total), 0), 2),
      'taxed_sales', round(coalesce(sum(case when tax_total <> 0 then total - tax_total end), 0), 2),
      'collected', round(coalesce(sum(total), 0), 2),
      'cost', round(coalesce(sum(cost_total), 0), 2),
      'receipts', count(*) filter (where kind = 'sale'),
      'refund_count', count(*) filter (where kind = 'refund'))
    into v_totals from public.report_sales(v_store, p_from, p_to);
  v_totals := v_totals || jsonb_build_object(
    'net_sales', round((v_totals ->> 'gross')::numeric - (v_totals ->> 'refunds')::numeric - (v_totals ->> 'discounts')::numeric, 2),
    'profit', round((v_totals ->> 'collected')::numeric - (v_totals ->> 'taxes')::numeric - (v_totals ->> 'cost')::numeric, 2),
    'avg_ticket', case when (v_totals ->> 'receipts')::int > 0
                       then round((v_totals ->> 'collected')::numeric / (v_totals ->> 'receipts')::int, 2) else 0 end);

  return jsonb_build_object(
    'totals', v_totals,
    'by_day', coalesce((select jsonb_agg(x order by x.date) from (
        select to_char((created_at at time zone 'UTC') - make_interval(mins => p_tz), 'YYYY-MM-DD') as date,
               round(sum(total), 2) as net, count(*) filter (where kind = 'sale') as receipts
          from public.report_sales(v_store, p_from, p_to) group by 1) x), '[]'::jsonb),
    'by_hour', (select jsonb_agg(jsonb_build_object('hour', h, 'net', coalesce(x.net, 0), 'receipts', coalesce(x.receipts, 0)) order by h)
        from generate_series(0, 23) h
        left join (select extract(hour from (created_at at time zone 'UTC') - make_interval(mins => p_tz))::int as hr,
                          round(sum(total), 2) as net, count(*) filter (where kind = 'sale') as receipts
                     from public.report_sales(v_store, p_from, p_to) group by 1) x on x.hr = h),
    'by_item', coalesce((select jsonb_agg(x order by x.net desc) from (
        select i.name || coalesce(' (' || i.variant_name || ')', '') as name, sum(i.qty) as qty,
               round(sum(i.line_total), 2) as net, round(sum(i.unit_cost * i.qty), 2) as cost
          from public.sale_items i join public.report_sales(v_store, p_from, p_to) s on s.id = i.sale_id group by 1) x), '[]'::jsonb),
    'by_category', coalesce((select jsonb_agg(x order by x.net desc) from (
        select coalesce(c.name, 'Uncategorized') as name, sum(i.qty) as qty, round(sum(i.line_total), 2) as net
          from public.sale_items i join public.report_sales(v_store, p_from, p_to) s on s.id = i.sale_id left join public.categories c on c.id = i.category_id group by 1) x), '[]'::jsonb),
    'by_employee', coalesce((select jsonb_agg(x order by x.net desc) from (
        select coalesce(e.name, '—') as name, count(*) filter (where s.kind = 'sale') as receipts, round(sum(s.total), 2) as net
          from public.report_sales(v_store, p_from, p_to) s left join public.employees e on e.id = s.employee_id group by s.employee_id, e.name) x), '[]'::jsonb),
    'by_order_type', coalesce((select jsonb_agg(x order by x.net desc) from (
        select coalesce(order_type, 'Not set') as name, count(*) filter (where kind = 'sale') as receipts, round(sum(total), 2) as net
          from public.report_sales(v_store, p_from, p_to) group by 1) x), '[]'::jsonb),
    'by_payment', coalesce((select jsonb_agg(x order by x.amount desc) from (
        select payment_type as name, count(*) as count, round(sum(total), 2) as amount from public.report_sales(v_store, p_from, p_to) group by 1) x), '[]'::jsonb),
    'low_stock', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'stock', stock, 'low_stock', low_stock) order by stock)
        from public.items where store_id = v_store and track_stock and active and stock <= low_stock), '[]'::jsonb));
end;
$$;
