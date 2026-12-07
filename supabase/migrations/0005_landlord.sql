-- 0005_landlord.sql
-- Landlord console: create and manage stores, see each store's sales.
-- Store owners can see and rotate their own join code (for linking devices).

create or replace function public.require_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only the landlord can do this' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.store_stats(p_store uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
      'gross', round(coalesce(sum(case when kind = 'sale' then total end), 0), 2),
      'refunds', round(coalesce(sum(case when kind = 'refund' then -total end), 0), 2),
      'net', round(coalesce(sum(total), 0), 2),
      'tickets', count(*) filter (where kind = 'sale'),
      'rent_due', round(coalesce(sum(total), 0) * (select rent_percent from public.stores where id = p_store) / 100, 2),
      'last_sale_at', (select max(created_at) from public.sales where store_id = p_store),
      'staff', (select count(*) from public.employees where store_id = p_store and active),
      'devices', (select count(*) from public.devices where store_id = p_store),
      'shift_open', exists (select 1 from public.shifts where store_id = p_store and closed_at is null))
    from public.sales
   where store_id = p_store
     and created_at >= coalesce(p_from, '-infinity') and created_at < coalesce(p_to, 'infinity');
$$;

create or replace function public.store_json(p_store uuid, p_from timestamptz default null, p_to timestamptz default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(s) || jsonb_build_object(
      'join_code', sp.join_code,
      'owners', coalesce((select jsonb_agg(jsonb_build_object('name', e.name, 'email', e.email, 'has_login', e.user_id is not null) order by e.created_at)
                            from public.employees e where e.store_id = s.id and e.role = 'owner' and e.active), '[]'::jsonb),
      'stats', public.store_stats(s.id, p_from, p_to))
    from public.stores s join public.store_private sp on sp.store_id = s.id
   where s.id = p_store;
$$;

create or replace function public.landlord_stores(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(public.store_json(id, p_from, p_to) order by active desc, name) from public.stores), '[]'::jsonb);
end;
$$;

/*
 p = { name, slug, business_type, currency?, owner_name, owner_email, pin, contact_phone?,
       rent_percent?, notes?, seed_sample?, ph_statutory? }
*/
create or replace function public.landlord_create_store(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid;
  v_owner uuid;
  v_slug text := lower(trim(coalesce(p ->> 'slug', '')));
  v_type text := coalesce(nullif(p ->> 'business_type', ''), 'other');
begin
  perform public.require_admin();
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Enter the store name'; end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,29}$' then
    raise exception 'The store code can only have small letters, numbers and dashes (2–30 characters)';
  end if;
  if exists (select 1 from public.stores where slug = v_slug) then
    raise exception 'The store code “%” is already taken', v_slug;
  end if;
  if coalesce(trim(p ->> 'owner_name'), '') = '' then raise exception 'Enter the owner''s name'; end if;
  if coalesce(trim(p ->> 'owner_email'), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter the owner''s email address. They use it to log in to the back office.';
  end if;
  if not public.valid_pin(p ->> 'pin') then raise exception 'The owner PIN must be 4 to 8 digits'; end if;

  insert into public.stores (slug, name, contact_name, contact_phone, rent_percent, notes)
  values (v_slug, trim(p ->> 'name'), trim(p ->> 'owner_name'), nullif(p ->> 'contact_phone', ''),
          coalesce(nullif(p ->> 'rent_percent', '')::numeric, 0), nullif(p ->> 'notes', ''))
  returning id into v_store;
  insert into public.store_private (store_id, pin_secret, join_code)
  values (v_store, encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'),
          public.new_join_code());
  insert into public.store_settings (store_id, data)
  values (v_store, jsonb_build_object('store_name', trim(p ->> 'name'), 'business_type', v_type,
          'currency', coalesce(nullif(p ->> 'currency', ''), '₱'), 'ph_statutory', coalesce((p ->> 'ph_statutory')::boolean, true)));
  insert into public.employees (store_id, name, role, position, email, pay_type, rate, statutory, hired_at)
  values (v_store, trim(p ->> 'owner_name'), 'owner', 'Owner', lower(trim(p ->> 'owner_email')), 'monthly', 0, false, current_date)
  returning id into v_owner;
  insert into public.employee_secrets (employee_id, store_id, pin_hash) values (v_owner, v_store, public.pin_hash(v_store, p ->> 'pin'));
  if coalesce((p ->> 'seed_sample')::boolean, false) and v_type = 'coffee' then
    perform public.seed_coffee_menu(v_store);
  end if;
  return public.store_json(v_store);
end;
$$;

create or replace function public.landlord_update_store(p_store uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  update public.stores set
    name = coalesce(nullif(trim(p ->> 'name'), ''), name),
    active = coalesce((p ->> 'active')::boolean, active),
    contact_name = case when p ? 'contact_name' then nullif(p ->> 'contact_name', '') else contact_name end,
    contact_phone = case when p ? 'contact_phone' then nullif(p ->> 'contact_phone', '') else contact_phone end,
    rent_percent = coalesce(nullif(p ->> 'rent_percent', '')::numeric, case when p ? 'rent_percent' then 0 else rent_percent end),
    notes = case when p ? 'notes' then nullif(p ->> 'notes', '') else notes end
  where id = p_store;
  if not found then raise exception 'Store not found'; end if;
  return public.store_json(p_store);
end;
$$;

-- For an owner who forgot their PIN. Signs that owner out of every device.
create or replace function public.landlord_set_owner_pin(p_store uuid, p_pin text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_owner public.employees;
begin
  perform public.require_admin();
  if not public.valid_pin(p_pin) then raise exception 'The PIN must be 4 to 8 digits'; end if;
  select * into v_owner from public.employees where store_id = p_store and role = 'owner' and active order by created_at limit 1;
  if v_owner.id is null then raise exception 'This store has no active owner'; end if;
  if exists (select 1 from public.employee_secrets where store_id = p_store and pin_hash = public.pin_hash(p_store, p_pin) and employee_id <> v_owner.id) then
    raise exception 'Another employee of this store already uses that PIN';
  end if;
  insert into public.employee_secrets (employee_id, store_id, pin_hash) values (v_owner.id, p_store, public.pin_hash(p_store, p_pin))
  on conflict (employee_id) do update set pin_hash = excluded.pin_hash;
  update public.devices set employee_id = null where employee_id = v_owner.id;
  return v_owner.name;
end;
$$;

-- Owners (email login) see their store's join code; the landlord can pass any store.
create or replace function public.store_join_code(p_store uuid default null)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_store uuid := p_store;
begin
  if v_store is null or not public.is_platform_admin() then
    v_store := public.require_level(3);
  end if;
  return (select join_code from public.store_private where store_id = v_store);
end;
$$;

-- A new code stops the old QR code from linking more devices. Linked devices stay linked.
create or replace function public.rotate_join_code(p_store uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := p_store;
  v_code text := public.new_join_code();
begin
  if v_store is null or not public.is_platform_admin() then
    v_store := public.require_level(3);
  end if;
  update public.store_private set join_code = v_code where store_id = v_store;
  return v_code;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sample coffee-shop menu for a new store
-- ---------------------------------------------------------------------------
create or replace function public.seed_coffee_menu(p_store uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_hot uuid; v_iced uuid; v_non uuid; v_pastry uuid;
  v_milk uuid; v_addons uuid; v_sugar uuid;
  v_item uuid;
  d record;
begin
  insert into public.categories (store_id, name, color, sort) values (p_store, 'Hot Coffee', '#92400e', 1) returning id into v_hot;
  insert into public.categories (store_id, name, color, sort) values (p_store, 'Iced Coffee', '#0e7490', 2) returning id into v_iced;
  insert into public.categories (store_id, name, color, sort) values (p_store, 'Non-Coffee', '#be185d', 3) returning id into v_non;
  insert into public.categories (store_id, name, color, sort) values (p_store, 'Pastries', '#a16207', 4) returning id into v_pastry;

  insert into public.modifier_groups (store_id, name, required, multiple) values (p_store, 'Milk', false, false) returning id into v_milk;
  insert into public.modifier_options (store_id, group_id, name, price, sort)
  select p_store, v_milk, n, 30, o - 1 from unnest(array['Oat milk', 'Almond milk', 'Soy milk']) with ordinality t(n, o);
  insert into public.modifier_groups (store_id, name, required, multiple) values (p_store, 'Add-ons', false, true) returning id into v_addons;
  insert into public.modifier_options (store_id, group_id, name, price, sort)
  select p_store, v_addons, n, pr, o - 1 from unnest(array['Extra shot', 'Vanilla syrup', 'Caramel syrup', 'Whipped cream'], array[35, 25, 25, 20]) with ordinality t(n, pr, o);
  insert into public.modifier_groups (store_id, name, required, multiple) values (p_store, 'Sugar level', false, false) returning id into v_sugar;
  insert into public.modifier_options (store_id, group_id, name, price, sort)
  select p_store, v_sugar, n, 0, o - 1 from unnest(array['0%', '25%', '50%', '100%']) with ordinality t(n, o);

  for d in select * from (values
      (v_hot, 'Americano', 110, 30, '#78350f'), (v_hot, 'Cafe Latte', 140, 40, '#92400e'),
      (v_hot, 'Cappuccino', 140, 40, '#a16207'), (v_hot, 'Spanish Latte', 160, 45, '#b45309'),
      (v_iced, 'Iced Americano', 120, 32, '#155e75'), (v_iced, 'Iced Latte', 150, 42, '#0e7490'),
      (v_iced, 'Iced Caramel Macchiato', 175, 50, '#0891b2'), (v_iced, 'Iced Mocha', 170, 48, '#164e63'),
      (v_non, 'Matcha Latte', 165, 50, '#4d7c0f'), (v_non, 'Hot Chocolate', 130, 35, '#7c2d12'),
      (v_non, 'Strawberry Milk', 150, 40, '#be185d')) as t(cat, name, price, cost, color) loop
    insert into public.items (store_id, name, category_id, price, cost, color) values (p_store, d.name, d.cat, d.price, d.cost, d.color)
    returning id into v_item;
    insert into public.item_variants (store_id, item_id, name, price, cost, sort) values
      (p_store, v_item, '12 oz', d.price, d.cost, 0), (p_store, v_item, '16 oz', d.price + 25, d.cost + 8, 1);
    insert into public.item_modifier_groups (store_id, item_id, group_id) values (p_store, v_item, v_milk), (p_store, v_item, v_addons);
    if d.cat <> v_hot then
      insert into public.item_modifier_groups (store_id, item_id, group_id) values (p_store, v_item, v_sugar);
    end if;
  end loop;
  insert into public.items (store_id, name, category_id, price, cost, color, track_stock, stock, low_stock) values
    (p_store, 'Butter Croissant', v_pastry, 95, 35, '#ca8a04', true, 24, 5),
    (p_store, 'Chocolate Chip Cookie', v_pastry, 65, 20, '#854d0e', true, 24, 5),
    (p_store, 'Blueberry Muffin', v_pastry, 85, 30, '#4338ca', true, 24, 5),
    (p_store, 'Ensaymada', v_pastry, 75, 25, '#d97706', true, 24, 5);
  insert into public.discounts (store_id, name, type, value) values
    (p_store, 'Senior / PWD', 'percent', 20), (p_store, 'Employee', 'percent', 10), (p_store, 'Promo ₱20 off', 'amount', 20);
end;
$$;
