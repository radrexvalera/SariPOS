-- 0003_store_functions.sql
-- RPCs for sessions, catalog, sales and shifts. Clients never write sales,
-- sale items, shifts, cash movements or stock directly: these SECURITY DEFINER
-- functions check the caller's store and role, re-price everything from the
-- catalog, and run in one transaction.

-- ---------------------------------------------------------------------------
-- Settings. Keep in sync with shared/settings.js (a test checks this).
-- ---------------------------------------------------------------------------
create or replace function public.default_settings()
returns jsonb language sql immutable set search_path = public as $$
  select '{
    "store_name": "My Store", "business_type": "other", "address": "", "phone": "", "tin": "",
    "currency": "₱", "tax_name": "VAT", "tax_rate": 12, "tax_inclusive": true,
    "receipt_header": "", "receipt_footer": "Thank you! Come again.",
    "payment_types": ["Cash", "Card", "GCash", "Maya"], "order_types": ["Dine in", "Take out", "Delivery"],
    "require_shift": true, "loyalty_percent": 0,
    "pay_frequency": "semi-monthly", "grace_minutes": 10, "break_minutes": 60, "ot_multiplier": 1.25,
    "ot_min_minutes": 30, "count_early_in": false, "ph_statutory": true,
    "face_threshold": 0.5, "require_photo": true
  }'::jsonb;
$$;

create or replace function public.settings_of(p_store uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.default_settings() || coalesce((select data from public.store_settings where store_id = p_store), '{}'::jsonb);
$$;

-- ---------------------------------------------------------------------------
-- Session: who am I, enroll a device, PIN login/logout, claim an invite
-- ---------------------------------------------------------------------------
create or replace function public.employee_json(e public.employees)
returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(e) - 'user_id' || jsonb_build_object('has_login', e.user_id is not null);
$$;

create or replace function public.whoami()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ctx record;
  v_dev public.devices;
  v_store public.stores;
  v_emp public.employees;
  v_user record;
begin
  select id, email, coalesce(is_anonymous, false) as is_anonymous into v_user from auth.users where id = auth.uid();
  select * into v_ctx from public.app_context();
  select * into v_dev from public.devices where user_id = auth.uid();
  select * into v_store from public.stores where id = coalesce(v_ctx.store_id, v_dev.store_id);
  if v_ctx.employee_id is not null then
    select * into v_emp from public.employees where id = v_ctx.employee_id;
  end if;
  return jsonb_build_object(
    'user_id', auth.uid(),
    'email', v_user.email,
    'is_anonymous', coalesce(v_user.is_anonymous, false),
    'is_admin', public.is_platform_admin(),
    'device', case when v_dev.user_id is null then null else jsonb_build_object('name', v_dev.name, 'store_id', v_dev.store_id) end,
    'store', case when v_store.id is null then null else jsonb_build_object('id', v_store.id, 'slug', v_store.slug, 'name', v_store.name, 'active', v_store.active) end,
    'employee', case when v_emp.id is null then null else public.employee_json(v_emp) end,
    'level', coalesce(v_ctx.level, -99),
    'via', v_ctx.via,
    'settings', case when v_store.id is null or not v_store.active then null else public.settings_of(v_store.id) end
  );
end;
$$;

-- Link this (anonymous) device to the store whose join code was scanned.
create or replace function public.enroll_device(p_code text, p_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select sp.store_id into v_store from public.store_private sp join public.stores s on s.id = sp.store_id
   where sp.join_code = upper(trim(p_code)) and s.active;
  if v_store is null then
    raise exception 'This store link is not valid any more. Ask the owner for a new QR code.';
  end if;
  insert into public.devices (user_id, store_id, name, last_seen)
  values (auth.uid(), v_store, nullif(trim(coalesce(p_name, '')), ''), now())
  on conflict (user_id) do update
    set store_id = excluded.store_id, name = coalesce(excluded.name, devices.name),
        employee_id = case when devices.store_id = excluded.store_id then devices.employee_id end,
        last_seen = now();
  return public.whoami();
end;
$$;

create or replace function public.unenroll_device()
returns void language sql security definer set search_path = public as $$
  delete from public.devices where user_id = auth.uid();
$$;

-- Shared PIN check with lockout. Returns the employee, or raises.
-- Callers must not raise after a failed attempt, or the counter would roll back;
-- so this returns null on a wrong PIN and the caller reports it.
create or replace function public.check_pin(p_store uuid, p_pin text)
returns public.employees language plpgsql security definer set search_path = public as $$
declare
  v_att public.pin_attempts;
  v_emp public.employees;
  v_mins integer;
begin
  insert into public.pin_attempts (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select * into v_att from public.pin_attempts where user_id = auth.uid() for update;
  if v_att.locked_until > now() then
    v_mins := ceil(extract(epoch from v_att.locked_until - now()) / 60);
    raise exception 'Too many wrong tries. Wait % minute% and try again.', v_mins, case when v_mins = 1 then '' else 's' end;
  end if;
  if public.valid_pin(p_pin) then
    select e.* into v_emp from public.employee_secrets s join public.employees e on e.id = s.employee_id
     where s.store_id = p_store and s.pin_hash = public.pin_hash(p_store, p_pin) and e.active;
  end if;
  if v_emp.id is null then
    update public.pin_attempts
       set failed = case when failed + 1 >= 8 then 0 else failed + 1 end,
           locked_until = case when failed + 1 >= 8 then now() + interval '5 minutes' else locked_until end
     where user_id = auth.uid();
    return null;
  end if;
  update public.pin_attempts set failed = 0, locked_until = null where user_id = auth.uid();
  return v_emp;
end;
$$;

-- Returns {ok, error?, me?}. Wrong PINs return ok=false instead of raising so the
-- lockout counter is saved.
create or replace function public.pin_login(p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_dev public.devices;
  v_emp public.employees;
begin
  select d.* into v_dev from public.devices d join public.stores s on s.id = d.store_id
   where d.user_id = auth.uid() and s.active;
  if v_dev.user_id is null then
    raise exception 'This device is not linked to a store' using errcode = '42501';
  end if;
  v_emp := public.check_pin(v_dev.store_id, p_pin);
  if v_emp.id is null then
    return jsonb_build_object('ok', false, 'error', 'Wrong PIN');
  end if;
  if v_emp.role = 'staff' then
    return jsonb_build_object('ok', false, 'error', 'This employee has no register access. Use the Time Clock instead.');
  end if;
  update public.devices set employee_id = v_emp.id, signed_in_at = now(), last_seen = now() where user_id = auth.uid();
  return jsonb_build_object('ok', true, 'me', public.whoami());
end;
$$;

create or replace function public.pin_logout()
returns void language sql security definer set search_path = public as $$
  update public.devices set employee_id = null, signed_in_at = null where user_id = auth.uid();
$$;

-- An email account whose (confirmed) address matches an employee's email is
-- linked to that employee. One store per account.
create or replace function public.claim_invites()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  v_confirmed timestamptz;
  v_anon boolean;
begin
  select email, email_confirmed_at, coalesce(is_anonymous, false) into v_email, v_confirmed, v_anon
    from auth.users where id = auth.uid();
  if v_email is not null and v_confirmed is not null and not v_anon
     and not exists (select 1 from public.employees where user_id = auth.uid()) then
    update public.employees set user_id = auth.uid()
     where id = (
       select e.id from public.employees e join public.stores s on s.id = e.store_id
        where e.user_id is null and e.active and s.active and lower(e.email) = lower(v_email)
        order by public.role_level(e.role) desc, e.created_at
        limit 1);
  end if;
  return public.whoami();
end;
$$;

-- ---------------------------------------------------------------------------
-- Catalog writes that touch several tables
-- ---------------------------------------------------------------------------
create or replace function public.save_item(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_cat uuid := nullif(p ->> 'category_id', '')::uuid;
  v record;
  i integer := 0;
begin
  if coalesce(trim(p ->> 'name'), '') = '' then
    raise exception 'Item name is required';
  end if;
  if v_cat is not null and not exists (select 1 from public.categories where id = v_cat and store_id = v_store) then
    raise exception 'Category not found';
  end if;
  if v_id is not null then
    update public.items set
      name = trim(p ->> 'name'), category_id = v_cat,
      price = coalesce(nullif(p ->> 'price', '')::numeric, 0), cost = coalesce(nullif(p ->> 'cost', '')::numeric, 0),
      sku = nullif(p ->> 'sku', ''), barcode = nullif(p ->> 'barcode', ''),
      color = coalesce(nullif(p ->> 'color', ''), '#64748b'), image = nullif(p ->> 'image', ''),
      track_stock = coalesce((p ->> 'track_stock')::boolean, false),
      low_stock = coalesce(nullif(p ->> 'low_stock', '')::numeric, 0),
      active = coalesce((p ->> 'active')::boolean, true)
    where id = v_id and store_id = v_store;
    if not found then raise exception 'Item not found'; end if;
    delete from public.item_variants where item_id = v_id;
    delete from public.item_modifier_groups where item_id = v_id;
  else
    insert into public.items (store_id, name, category_id, price, cost, sku, barcode, color, image, track_stock, low_stock, active, stock)
    values (v_store, trim(p ->> 'name'), v_cat,
      coalesce(nullif(p ->> 'price', '')::numeric, 0), coalesce(nullif(p ->> 'cost', '')::numeric, 0),
      nullif(p ->> 'sku', ''), nullif(p ->> 'barcode', ''), coalesce(nullif(p ->> 'color', ''), '#64748b'), nullif(p ->> 'image', ''),
      coalesce((p ->> 'track_stock')::boolean, false), coalesce(nullif(p ->> 'low_stock', '')::numeric, 0),
      coalesce((p ->> 'active')::boolean, true), coalesce(nullif(p ->> 'stock', '')::numeric, 0))
    returning id into v_id;
  end if;
  for v in select x from jsonb_array_elements(coalesce(p -> 'variants', '[]')) x loop
    if coalesce(trim(v.x ->> 'name'), '') <> '' then
      insert into public.item_variants (store_id, item_id, name, price, cost, sku, sort)
      values (v_store, v_id, trim(v.x ->> 'name'), coalesce(nullif(v.x ->> 'price', '')::numeric, 0),
              coalesce(nullif(v.x ->> 'cost', '')::numeric, 0), nullif(v.x ->> 'sku', ''), i);
      i := i + 1;
    end if;
  end loop;
  insert into public.item_modifier_groups (store_id, item_id, group_id)
  select distinct v_store, v_id, g.id from public.modifier_groups g
   where g.store_id = v_store and g.id in (select (jsonb_array_elements_text(coalesce(p -> 'modifier_group_ids', '[]')))::uuid);
  return v_id;
end;
$$;

create or replace function public.save_modifier_group(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v record;
  i integer := 0;
begin
  if coalesce(trim(p ->> 'name'), '') = '' then
    raise exception 'Name is required';
  end if;
  if v_id is not null then
    update public.modifier_groups set name = trim(p ->> 'name'),
      required = coalesce((p ->> 'required')::boolean, false), multiple = coalesce((p ->> 'multiple')::boolean, true)
     where id = v_id and store_id = v_store;
    if not found then raise exception 'Modifier group not found'; end if;
    delete from public.modifier_options where group_id = v_id;
  else
    insert into public.modifier_groups (store_id, name, required, multiple)
    values (v_store, trim(p ->> 'name'), coalesce((p ->> 'required')::boolean, false), coalesce((p ->> 'multiple')::boolean, true))
    returning id into v_id;
  end if;
  for v in select x from jsonb_array_elements(coalesce(p -> 'options', '[]')) x loop
    if coalesce(trim(v.x ->> 'name'), '') <> '' then
      insert into public.modifier_options (store_id, group_id, name, price, sort)
      values (v_store, v_id, trim(v.x ->> 'name'), coalesce(nullif(v.x ->> 'price', '')::numeric, 0), i);
      i := i + 1;
    end if;
  end loop;
  return v_id;
end;
$$;

-- mode: 'receive' adds, 'loss' removes, 'count' sets the counted quantity.
create or replace function public.adjust_stock(p_item uuid, p_mode text, p_quantity numeric, p_reason text default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_item public.items;
  v_change numeric;
begin
  select * into v_item from public.items where id = p_item and store_id = v_store for update;
  if v_item.id is null then raise exception 'Item not found'; end if;
  v_change := case p_mode when 'count' then coalesce(p_quantity, 0) - v_item.stock
                          when 'loss' then -abs(coalesce(p_quantity, 0))
                          else abs(coalesce(p_quantity, 0)) end;
  update public.items set stock = stock + v_change, track_stock = true where id = p_item;
  insert into public.stock_adjustments (store_id, item_id, change, reason, note, employee_id)
  values (v_store, p_item, v_change, coalesce(nullif(p_reason, ''), p_mode, 'adjustment'), nullif(p_note, ''), public.app_employee());
end;
$$;

create or replace function public.list_customers(p_q text default '')
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(c order by c.name), '[]'::jsonb) from (
    select c.*,
      (select count(*) from public.sales s where s.customer_id = c.id and s.kind = 'sale') as visits,
      (select coalesce(sum(total), 0) from public.sales s where s.customer_id = c.id) as total_spent,
      (select max(created_at) from public.sales s where s.customer_id = c.id) as last_visit
    from public.customers c
    where c.store_id = public.require_level(1)
      and (coalesce(p_q, '') = '' or c.name ilike '%' || p_q || '%' or c.phone ilike '%' || p_q || '%' or c.email ilike '%' || p_q || '%')
    order by c.name limit 300
  ) c;
$$;

-- ---------------------------------------------------------------------------
-- Bundle deals (mirror of shared/deals.js applyDeals)
-- p_lines: [{item_id, category_id, base_price, qty}]
-- ---------------------------------------------------------------------------
create or replace function public.apply_deals(p_store uuid, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_n integer := jsonb_array_length(p_lines);
  v_left numeric[];
  v_out jsonb := '[]'::jsonb;
  d public.deals;
  v_idx integer[];
  v_price numeric[];
  v_line jsonb;
  v_bundles integer;
  v_regular numeric;
  v_used integer[];
  v_amount numeric;
  u integer;
begin
  select coalesce(array_agg(floor((x ->> 'qty')::numeric) order by o), '{}') into v_left
    from jsonb_array_elements(p_lines) with ordinality t(x, o);
  for d in select * from public.deals where store_id = p_store and active order by created_at, id loop
    continue when d.qty < 2;
    v_idx := '{}'; v_price := '{}';
    for i in 1..v_n loop
      v_line := p_lines -> (i - 1);
      if (v_line ->> 'item_id')::uuid = any (d.item_ids)
         or (nullif(v_line ->> 'category_id', '') is not null and (v_line ->> 'category_id')::uuid = any (d.category_ids)) then
        for k in 1..greatest(v_left[i], 0)::integer loop
          v_idx := v_idx || i;
          v_price := v_price || coalesce((v_line ->> 'base_price')::numeric, 0);
        end loop;
      end if;
    end loop;
    v_bundles := floor(coalesce(array_length(v_idx, 1), 0) / d.qty);
    continue when v_bundles = 0;
    select coalesce(sum(p), 0), array_agg(i) into v_regular, v_used from (
      select i, p from unnest(v_idx, v_price) with ordinality as x(i, p, o) order by p desc, o limit v_bundles * d.qty
    ) s;
    v_amount := round(v_regular - v_bundles * d.price, 2);
    continue when v_amount <= 0;  -- the deal would cost more than buying separately
    foreach u in array v_used loop
      v_left[u] := v_left[u] - 1;
    end loop;
    v_out := v_out || jsonb_build_object('id', 'deal-' || d.id, 'deal_id', d.id,
      'name', case when v_bundles > 1 then d.name || ' x' || v_bundles else d.name end,
      'type', 'deal', 'bundles', v_bundles, 'amount', v_amount);
  end loop;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sales
-- ---------------------------------------------------------------------------
create or replace function public.open_shift_of(p_store uuid)
returns public.shifts language sql stable security definer set search_path = public as $$
  select * from public.shifts where store_id = p_store and closed_at is null order by opened_at desc limit 1;
$$;

create or replace function public.get_sale(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(s) || jsonb_build_object(
      'employee_name', e.name, 'customer_name', c.name, 'customer_points', c.points,
      'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.line_no) from public.sale_items i where i.sale_id = s.id), '[]'::jsonb),
      'refunds', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'receipt_no', r.receipt_no, 'total', r.total, 'created_at', r.created_at) order by r.created_at)
                           from public.sales r where r.refund_of = s.id), '[]'::jsonb))
    from public.sales s
    left join public.employees e on e.id = s.employee_id
    left join public.customers c on c.id = s.customer_id
   where s.id = p_id and s.store_id = public.require_level(1);
$$;

create or replace function public.next_receipt_no(p_store uuid, p_prefix text default '')
returns text language sql security definer set search_path = public as $$
  update public.store_private set receipt_seq = receipt_seq + 1 where store_id = p_store
  returning p_prefix || lpad(receipt_seq::text, 6, '0');
$$;

/*
 p = { id?, lines: [{item_id, variant_id?, modifier_ids?: [], qty, note?}], discount_ids?: [],
       customer_id?, order_type?, payment_type, amount_paid?, note?, ticket_id? }
 Prices come from the catalog, never from the client. Idempotent on p.id.
*/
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
  v_rate numeric := coalesce((v_settings ->> 'tax_rate')::numeric, 0) / 100;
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

create or replace function public.list_sales(p_from timestamptz default null, p_to timestamptz default null, p_q text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(r order by r.created_at desc), '[]'::jsonb) from (
    select s.id, s.receipt_no, s.kind, s.refund_of, s.total, s.payment_type, s.order_type, s.created_at,
           e.name as employee_name, c.name as customer_name,
           (select count(*) from public.sales x where x.refund_of = s.id) as refund_count
      from public.sales s
      left join public.employees e on e.id = s.employee_id
      left join public.customers c on c.id = s.customer_id
     where s.store_id = public.require_level(1)
       and (p_from is null or s.created_at >= p_from)
       and (p_to is null or s.created_at < p_to)
       and (coalesce(p_q, '') = '' or s.receipt_no ilike '%' || p_q || '%' or c.name ilike '%' || p_q || '%')
     order by s.created_at desc
     limit 500
  ) r;
$$;

-- p_lines: [{sale_item_id, qty}]. Refunds a proportional share of discounts and tax.
create or replace function public.refund_sale(p_sale uuid, p_lines jsonb, p_restock boolean default true, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_sale public.sales;
  v_shift public.shifts;
  v_it public.sale_items;
  v_q numeric;
  v_portion numeric := 0;
  v_cost numeric := 0;
  v_ratio numeric;
  v_total numeric;
  v_id uuid := gen_random_uuid();
  v_n integer := 0;
  v_count integer := 0;
  v_want jsonb := '{}'::jsonb;
  v_l jsonb;
begin
  select * into v_sale from public.sales where id = p_sale and store_id = v_store and kind = 'sale' for update;
  if v_sale.id is null then raise exception 'Receipt not found'; end if;
  v_shift := public.open_shift_of(v_store);
  if coalesce((public.settings_of(v_store) ->> 'require_shift')::boolean, true) and v_shift.id is null then
    raise exception 'Open a shift before refunding';
  end if;
  for v_l in select x from jsonb_array_elements(coalesce(p_lines, '[]')) x loop
    v_want := v_want || jsonb_build_object(v_l ->> 'sale_item_id', (v_l ->> 'qty')::numeric);
  end loop;
  for v_it in select * from public.sale_items where sale_id = v_sale.id order by line_no loop
    v_q := (v_want ->> v_it.id::text)::numeric;
    continue when v_q is null or v_q = 0;
    if v_q < 0 or v_q > v_it.qty - v_it.refunded_qty then
      raise exception 'Cannot refund % of %', v_q, v_it.name;
    end if;
    v_portion := v_portion + (v_it.line_total / v_it.qty) * v_q;
    v_cost := v_cost + v_it.unit_cost * v_q;
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then
    raise exception 'Select items to refund';
  end if;
  v_ratio := case when v_sale.subtotal <> 0 then v_portion / v_sale.subtotal else 0 end;
  v_total := round(v_sale.total * v_ratio, 2);

  insert into public.sales (id, store_id, receipt_no, kind, refund_of, shift_id, employee_id, customer_id, order_type, subtotal, discount_total,
    tax_total, total, cost_total, payment_type, amount_paid, change_due, points_earned, note)
  values (v_id, v_store, public.next_receipt_no(v_store, 'R'), 'refund', v_sale.id, v_shift.id, public.app_employee(), v_sale.customer_id,
    v_sale.order_type, -round(v_portion, 2), -round(v_sale.discount_total * v_ratio, 2), -round(v_sale.tax_total * v_ratio, 2), -v_total,
    -round(v_cost, 2), v_sale.payment_type, -v_total, 0, -round(v_sale.points_earned * v_ratio, 2), nullif(p_reason, ''));

  for v_it in select * from public.sale_items where sale_id = v_sale.id order by line_no loop
    v_q := (v_want ->> v_it.id::text)::numeric;
    continue when v_q is null or v_q = 0;
    v_n := v_n + 1;
    insert into public.sale_items (store_id, sale_id, line_no, item_id, variant_id, category_id, name, variant_name, modifiers, qty, unit_price, unit_cost, line_total, refund_source_id)
    values (v_store, v_id, v_n, v_it.item_id, v_it.variant_id, v_it.category_id, v_it.name, v_it.variant_name, v_it.modifiers,
      -v_q, v_it.unit_price, v_it.unit_cost, -round((v_it.line_total / v_it.qty) * v_q, 2), v_it.id);
    update public.sale_items set refunded_qty = refunded_qty + v_q where id = v_it.id;
    if coalesce(p_restock, true) and v_it.item_id is not null then
      update public.items set stock = stock + v_q where id = v_it.item_id and track_stock;
    end if;
  end loop;
  if v_sale.customer_id is not null and v_sale.points_earned <> 0 then
    update public.customers set points = greatest(0, points - round(v_sale.points_earned * v_ratio, 2)) where id = v_sale.customer_id;
  end if;
  return public.get_sale(v_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Shifts / cash drawer
-- ---------------------------------------------------------------------------
create or replace function public.shift_summary(p_shift uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v public.shifts;
  v_pay jsonb;
  v_moves jsonb;
  v_cash_sales numeric;
  v_cash_refunds numeric;
  v_in numeric;
  v_out numeric;
  v_totals jsonb;
begin
  select * into v from public.shifts where id = p_shift;
  if v.id is null then return null; end if;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_pay from (
    select payment_type, sum(case when kind = 'sale' then total else 0 end) as sales,
           sum(case when kind = 'refund' then total else 0 end) as refunds, count(*) as count
      from public.sales where shift_id = v.id group by payment_type order by payment_type) x;
  select coalesce(jsonb_agg(to_jsonb(m) || jsonb_build_object('employee_name', e.name) order by m.created_at), '[]'::jsonb) into v_moves
    from public.cash_movements m left join public.employees e on e.id = m.employee_id where m.shift_id = v.id;
  select coalesce(sum(case when kind = 'sale' then total end), 0), coalesce(sum(case when kind = 'refund' then total end), 0)
    into v_cash_sales, v_cash_refunds from public.sales where shift_id = v.id and lower(payment_type) = 'cash';
  select coalesce(sum(case when type = 'in' then amount end), 0), coalesce(sum(case when type = 'out' then amount end), 0)
    into v_in, v_out from public.cash_movements where shift_id = v.id;
  select jsonb_build_object(
      'gross', coalesce(sum(case when kind = 'sale' then subtotal end), 0),
      'refunds', coalesce(sum(case when kind = 'refund' then -total end), 0),
      'discounts', coalesce(sum(discount_total), 0), 'taxes', coalesce(sum(tax_total), 0), 'net', coalesce(sum(total), 0),
      'receipts', count(case when kind = 'sale' then 1 end))
    into v_totals from public.sales where shift_id = v.id;
  return to_jsonb(v) || jsonb_build_object(
    'opened_by_name', (select name from public.employees where id = v.opened_by),
    'closed_by_name', (select name from public.employees where id = v.closed_by),
    'payments', v_pay, 'movements', v_moves,
    'cash_sales', round(v_cash_sales, 2), 'cash_refunds', round(v_cash_refunds, 2),
    'cash_in', round(v_in, 2), 'cash_out', round(v_out, 2),
    'expected', round(v.opening_cash + v_cash_sales + v_cash_refunds + v_in - v_out, 2),
    'totals', v_totals);
end;
$$;

create or replace function public.shift_current()
returns jsonb language sql stable security definer set search_path = public as $$
  select public.shift_summary((public.open_shift_of(public.require_level(1))).id);
$$;

create or replace function public.shift_open(p_opening_cash numeric default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(1);
  v_id uuid;
begin
  if (public.open_shift_of(v_store)).id is not null then raise exception 'A shift is already open'; end if;
  insert into public.shifts (store_id, opened_by, opening_cash) values (v_store, public.app_employee(), coalesce(p_opening_cash, 0))
  returning id into v_id;
  return public.shift_summary(v_id);
end;
$$;

create or replace function public.shift_cash(p_type text, p_amount numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(1);
  v_shift public.shifts := public.open_shift_of(v_store);
begin
  if v_shift.id is null then raise exception 'No open shift'; end if;
  if p_type not in ('in', 'out') or coalesce(p_amount, 0) <= 0 then raise exception 'Enter an amount'; end if;
  insert into public.cash_movements (store_id, shift_id, type, amount, note, employee_id)
  values (v_store, v_shift.id, p_type, p_amount, nullif(p_note, ''), public.app_employee());
  return public.shift_summary(v_shift.id);
end;
$$;

create or replace function public.shift_close(p_actual_cash numeric, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(1);
  v_shift public.shifts := public.open_shift_of(v_store);
begin
  if v_shift.id is null then raise exception 'No open shift'; end if;
  update public.shifts set closed_at = now(), closed_by = public.app_employee(),
    expected_cash = (public.shift_summary(v_shift.id) ->> 'expected')::numeric,
    actual_cash = coalesce(p_actual_cash, 0), notes = nullif(p_notes, '')
   where id = v_shift.id;
  return public.shift_summary(v_shift.id);
end;
$$;

create or replace function public.shift_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public.shift_summary(s.id) order by s.opened_at desc), '[]'::jsonb)
    from (select id, opened_at from public.shifts where store_id = public.require_level(2) order by opened_at desc limit 100) s;
$$;
