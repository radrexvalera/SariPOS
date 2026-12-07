-- 0011_offline.sql
-- Offline selling. Phones record sales, shifts and cash movements on the
-- device first and upload them later, in order, through these functions.
--  * Shifts belong to one device (like Loyverse): every phone has its own cash
--    drawer, so phones that are offline at the same time never clash.
--  * sync_sale stores a sale exactly as the device recorded it: its prices,
--    discounts, time, cashier and receipt number (the owner chose "keep what
--    the phone charged"). It checks that the numbers add up, and it is
--    idempotent on the sale id, so retries never double a sale.
--  * sync_shift opens, records cash in/out, and closes a device's shift, with
--    ids made on the device (idempotent too).

-- ---------------------------------------------------------------------------
-- Shifts per device
-- ---------------------------------------------------------------------------
alter table public.shifts add column device_id uuid;   -- auth user of the device (or email login) that opened it
drop index public.shifts_one_open;
create unique index shifts_one_open_per_device on public.shifts
  (store_id, coalesce(device_id, '00000000-0000-0000-0000-000000000000'::uuid)) where closed_at is null;

-- The open shift of the calling device. Shifts from before this change (no
-- device) still count, until they are closed.
create or replace function public.open_shift_of(p_store uuid)
returns public.shifts language sql stable security definer set search_path = public as $$
  select * from public.shifts
   where store_id = p_store and closed_at is null and (device_id = auth.uid() or device_id is null)
   order by (device_id is null), opened_at desc
   limit 1;
$$;

create or replace function public.shift_open(p_opening_cash numeric default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(1);
  v_id uuid;
begin
  if (public.open_shift_of(v_store)).id is not null then raise exception 'A shift is already open'; end if;
  insert into public.shifts (store_id, device_id, opened_by, opening_cash)
  values (v_store, auth.uid(), public.app_employee(), coalesce(p_opening_cash, 0))
  returning id into v_id;
  return public.shift_summary(v_id);
end;
$$;

-- An employee of the store, or (if not) whoever the caller is logged in as.
create or replace function public.store_employee_or_caller(p_store uuid, p_employee text)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from public.employees where id = nullif(p_employee, '')::uuid and store_id = p_store),
    public.app_employee());
$$;

-- A device time, never in the future.
create or replace function public.device_time(p text)
returns timestamptz language sql stable as $$
  select least(coalesce(nullif(p, '')::timestamptz, now()), now());
$$;

-- ---------------------------------------------------------------------------
-- Upload a sale made on a device
-- ---------------------------------------------------------------------------
/*
 p = { id, receipt_no, created_at, employee_id, shift_id, customer_id?, order_type?, note?, ticket_id?,
       lines: [{item_id, variant_id?, variant_name?, name, modifiers: [{id, name, price}], note?, qty, unit_price}],
       discounts: [{id?, deal_id?, name, type, value?, amount}],
       subtotal, discount_total, tax_total, total, payment_type, amount_paid }
 Returns {id, receipt_no, duplicate}.
*/
create or replace function public.sync_sale(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(-1);
  v_settings jsonb := public.settings_of(v_store);
  v_id uuid := (p ->> 'id')::uuid;
  v_receipt text := coalesce(nullif(trim(p ->> 'receipt_no'), ''), '');
  v_shift uuid;
  v_emp uuid := public.store_employee_or_caller(v_store, p ->> 'employee_id');
  v_x jsonb;
  v_item public.items;
  v_var public.item_variants;
  v_qty numeric;
  v_unit numeric;
  v_lines jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_cost_total numeric := 0;
  v_cost numeric;
  v_discounts jsonb := coalesce(p -> 'discounts', '[]'::jsonb);
  v_discount_total numeric := round(coalesce(nullif(p ->> 'discount_total', '')::numeric, 0), 2);
  v_tax numeric := round(coalesce(nullif(p ->> 'tax_total', '')::numeric, 0), 2);
  v_total numeric := round(coalesce(nullif(p ->> 'total', '')::numeric, 0), 2);
  v_payment text := coalesce(nullif(p ->> 'payment_type', ''), 'Cash');
  v_paid numeric;
  v_customer public.customers;
  v_points numeric := 0;
  v_n integer := 0;
begin
  if v_id is null then raise exception 'The sale has no id'; end if;
  if exists (select 1 from public.sales where id = v_id) then
    if exists (select 1 from public.sales where id = v_id and store_id = v_store) then
      return (select jsonb_build_object('id', id, 'receipt_no', receipt_no, 'duplicate', true) from public.sales where id = v_id);
    end if;
    raise exception 'Duplicate sale id';
  end if;
  select id into v_shift from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and store_id = v_store;

  for v_x in select x from jsonb_array_elements(coalesce(p -> 'lines', '[]')) x loop
    select * into v_item from public.items where id = nullif(v_x ->> 'item_id', '')::uuid and store_id = v_store;
    select * into v_var from public.item_variants where id = nullif(v_x ->> 'variant_id', '')::uuid and item_id = v_item.id;
    v_qty := nullif(v_x ->> 'qty', '')::numeric;
    v_unit := nullif(v_x ->> 'unit_price', '')::numeric;
    if v_qty is null or v_qty <= 0 or v_unit is null or v_unit < 0 then
      raise exception 'A line of the sale has an invalid quantity or price';
    end if;
    v_cost := coalesce(v_var.cost, v_item.cost, 0);
    v_lines := v_lines || jsonb_build_object(
      'item_id', v_item.id, 'variant_id', v_var.id, 'category_id', v_item.category_id, 'track_stock', coalesce(v_item.track_stock, false),
      'name', coalesce(nullif(v_x ->> 'name', ''), v_item.name, 'Item'),
      'variant_name', coalesce(nullif(v_x ->> 'variant_name', ''), v_var.name),
      'modifiers', coalesce(v_x -> 'modifiers', '[]'::jsonb), 'note', nullif(v_x ->> 'note', ''),
      'qty', v_qty, 'unit_price', round(v_unit, 2), 'unit_cost', v_cost, 'line_total', round(v_unit * v_qty, 2));
    v_subtotal := v_subtotal + round(v_unit * v_qty, 2);
    v_cost_total := v_cost_total + v_cost * v_qty;
  end loop;
  if jsonb_array_length(v_lines) = 0 then raise exception 'The sale has no items'; end if;
  v_subtotal := round(v_subtotal, 2);

  -- The device's numbers must add up.
  if abs(v_subtotal - coalesce(nullif(p ->> 'subtotal', '')::numeric, v_subtotal)) > 0.011 then
    raise exception 'The sale total does not match its items';
  end if;
  if v_discount_total < 0 or v_discount_total > v_subtotal + 0.001 or v_tax < 0 then
    raise exception 'The sale discounts or tax are invalid';
  end if;
  if abs(v_total - (v_subtotal - v_discount_total + case when coalesce((v_settings ->> 'tax_inclusive')::boolean, true) then 0 else v_tax end)) > 0.011 then
    raise exception 'The sale total does not add up';
  end if;

  v_paid := round(coalesce(nullif(p ->> 'amount_paid', '')::numeric, v_total), 2);
  if lower(v_payment) <> 'cash' then v_paid := v_total; end if;
  if v_paid + 0.001 < v_total then raise exception 'Amount paid is less than the total'; end if;

  if nullif(p ->> 'customer_id', '') is not null then
    select * into v_customer from public.customers where id = (p ->> 'customer_id')::uuid and store_id = v_store;
    if v_customer.id is not null then
      v_points := round(v_total * coalesce((v_settings ->> 'loyalty_percent')::numeric, 0) / 100, 2);
    end if;
  end if;

  -- Receipt numbers are made on the device; keep it unless another sale has it.
  if v_receipt = '' then v_receipt := public.next_receipt_no(v_store);
  elsif exists (select 1 from public.sales where store_id = v_store and receipt_no = v_receipt) then
    v_receipt := v_receipt || '-' || left(v_id::text, 4);
  end if;

  insert into public.sales (id, store_id, receipt_no, kind, shift_id, employee_id, customer_id, order_type, subtotal, discount_total, discounts,
    tax_total, total, cost_total, payment_type, amount_paid, change_due, points_earned, note, created_at)
  values (v_id, v_store, v_receipt, 'sale', v_shift, v_emp, v_customer.id, nullif(p ->> 'order_type', ''),
    v_subtotal, v_discount_total, v_discounts, v_tax, v_total, round(v_cost_total, 2), v_payment, v_paid, round(v_paid - v_total, 2),
    v_points, nullif(p ->> 'note', ''), public.device_time(p ->> 'created_at'));

  for v_x in select x from jsonb_array_elements(v_lines) x loop
    v_n := v_n + 1;
    insert into public.sale_items (store_id, sale_id, line_no, item_id, variant_id, category_id, name, variant_name, modifiers, note, qty, unit_price, unit_cost, line_total)
    values (v_store, v_id, v_n, nullif(v_x ->> 'item_id', '')::uuid, nullif(v_x ->> 'variant_id', '')::uuid, nullif(v_x ->> 'category_id', '')::uuid,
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
  return jsonb_build_object('id', v_id, 'receipt_no', v_receipt, 'duplicate', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Upload a device's shift actions
-- ---------------------------------------------------------------------------
/*
 {op: 'open',  id, opening_cash, opened_at, employee_id}
 {op: 'cash',  id, shift_id, type: in|out, amount, note, created_at, employee_id}
 {op: 'close', shift_id, actual_cash, notes, closed_at, employee_id}
 Returns the shift summary.
*/
create or replace function public.sync_shift(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(-1);
  v_emp uuid := public.store_employee_or_caller(v_store, p ->> 'employee_id');
  v_op text := p ->> 'op';
  v_id uuid;
  v_shift public.shifts;
  v_old public.shifts;
begin
  if v_op = 'open' then
    v_id := (p ->> 'id')::uuid;
    select * into v_shift from public.shifts where id = v_id;
    if v_shift.id is not null then
      if v_shift.store_id <> v_store then raise exception 'Duplicate shift id'; end if;
      return public.shift_summary(v_id);
    end if;
    -- A shift this device left open on the server (e.g. its local data was cleared) is closed first.
    for v_old in select * from public.shifts where store_id = v_store and device_id = auth.uid() and closed_at is null loop
      update public.shifts set closed_at = public.device_time(p ->> 'opened_at'), closed_by = v_emp,
        expected_cash = (public.shift_summary(v_old.id) ->> 'expected')::numeric,
        notes = coalesce(notes || ' ', '') || '(Closed automatically: a new shift was opened on this device.)'
       where id = v_old.id;
    end loop;
    insert into public.shifts (id, store_id, device_id, opened_by, opened_at, opening_cash)
    values (v_id, v_store, auth.uid(), v_emp, public.device_time(p ->> 'opened_at'), greatest(coalesce(nullif(p ->> 'opening_cash', '')::numeric, 0), 0));
    return public.shift_summary(v_id);
  end if;

  select * into v_shift from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and store_id = v_store;
  if v_shift.id is null then raise exception 'Shift not found'; end if;

  if v_op = 'cash' then
    v_id := (p ->> 'id')::uuid;
    if not exists (select 1 from public.cash_movements where id = v_id) then
      if p ->> 'type' not in ('in', 'out') or coalesce(nullif(p ->> 'amount', '')::numeric, 0) <= 0 then raise exception 'Enter an amount'; end if;
      insert into public.cash_movements (id, store_id, shift_id, type, amount, note, employee_id, created_at)
      values (v_id, v_store, v_shift.id, p ->> 'type', (p ->> 'amount')::numeric, nullif(p ->> 'note', ''), v_emp, public.device_time(p ->> 'created_at'));
    end if;
    return public.shift_summary(v_shift.id);
  end if;

  if v_op = 'close' then
    if v_shift.closed_at is null then
      update public.shifts set closed_at = public.device_time(p ->> 'closed_at'), closed_by = v_emp,
        expected_cash = (public.shift_summary(v_shift.id) ->> 'expected')::numeric,
        actual_cash = coalesce(nullif(p ->> 'actual_cash', '')::numeric, 0), notes = nullif(p ->> 'notes', '')
       where id = v_shift.id;
    end if;
    return public.shift_summary(v_shift.id);
  end if;
  raise exception 'Unknown shift action';
end;
$$;

-- The highest receipt number a device has used, so a device whose local data
-- was cleared continues its series instead of repeating numbers.
create or replace function public.device_receipt_max(p_prefix text)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(max(nullif(regexp_replace(substr(receipt_no, length(p_prefix) + 2), '\D.*$', ''), '')::integer), 0)
    from public.sales
   where store_id = public.require_level(-1) and receipt_no like p_prefix || '-%';
$$;

-- ---------------------------------------------------------------------------
-- Privileges: new functions default to PUBLIC execute.
-- ---------------------------------------------------------------------------
revoke execute on function public.store_employee_or_caller(uuid, text), public.device_time(text),
  public.sync_sale(jsonb), public.sync_shift(jsonb), public.device_receipt_max(text)
  from public, anon, authenticated;
grant execute on function public.sync_sale(jsonb), public.sync_shift(jsonb), public.device_receipt_max(text) to authenticated;
