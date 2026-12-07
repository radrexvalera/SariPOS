-- 0008_saas.sql
-- SarapPOS as a SaaS: stores subscribe to the platform.
--  * Plans with a monthly price, managed by the platform admin.
--  * Each store has a plan, a free-trial end date and a paid-until date.
--    Payments are recorded by the platform admin (GCash, bank, cash) and
--    extend the paid-until date. After a grace period an unpaid store is
--    blocked: every store function refuses to run (see require_level), but
--    the owner can still sign in, see the subscription and pay.
--  * Self sign-up: a confirmed email account creates its own store (trial).
--  * The "landlord" functions are replaced by platform_* functions, and
--    percentage rent is removed.

-- ---------------------------------------------------------------------------
-- Plans, platform settings, payments
-- ---------------------------------------------------------------------------
create table public.plans (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  price       numeric(12,2) not null default 0 check (price >= 0),   -- per month
  description text,
  active      boolean not null default true,   -- inactive plans cannot be chosen for new stores
  sort        integer not null default 0,
  created_at  timestamptz not null default now()
);

create table public.platform_settings (
  id                   boolean primary key default true check (id),   -- a single row
  trial_days           integer not null default 14 check (trial_days between 0 and 365),
  grace_days           integer not null default 7 check (grace_days between 0 and 90),
  default_plan_id      uuid references public.plans (id) on delete set null,
  signups_open         boolean not null default true,
  timezone             text not null default 'Asia/Manila',
  currency             text not null default '₱',
  payment_instructions text not null default '',
  updated_at           timestamptz not null default now()
);

insert into public.plans (name, price, description, sort)
values ('Standard', 499, 'Register, time clock and payroll for one store', 1);
insert into public.platform_settings (default_plan_id) select id from public.plans order by sort limit 1;

alter table public.stores
  add column plan_id        uuid references public.plans (id) on delete set null,
  add column trial_ends     date,
  add column paid_until     date,
  add column billing_exempt boolean not null default false,   -- e.g. your own store or a demo: never billed
  add column created_by     uuid references auth.users (id) on delete set null,
  add column signup         boolean not null default false;   -- created by self sign-up

create table public.payments (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.stores (id) on delete cascade,
  amount      numeric(12,2) not null check (amount >= 0),
  months      integer not null check (months between 1 and 36),
  period_from date not null,
  period_to   date not null,
  method      text,
  reference   text,
  note        text,
  recorded_by uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index payments_store on public.payments (store_id, created_at desc);

-- Percentage rent belonged to the food-park landlord model.
drop function if exists public.landlord_stores(timestamptz, timestamptz);
drop function if exists public.landlord_create_store(jsonb);
drop function if exists public.landlord_update_store(uuid, jsonb);
drop function if exists public.landlord_set_owner_pin(uuid, text);
alter table public.stores drop column rent_percent;

-- ---------------------------------------------------------------------------
-- Subscription status
-- ---------------------------------------------------------------------------
create or replace function public.platform_today()
returns date language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce((select timezone from public.platform_settings), 'Asia/Manila'))::date;
$$;

-- {status, plan, trial_ends, paid_until, due_date, days_left, grace_until}
--   status: free (never billed) | trial | active (paid) | past_due (in grace) | expired (blocked)
create or replace function public.subscription_of(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  s public.stores;
  v_plan public.plans;
  v_today date := public.platform_today();
  v_grace integer := coalesce((select grace_days from public.platform_settings), 7);
  v_due date;
  v_status text;
begin
  select * into s from public.stores where id = p_store;
  if s.id is null then return null; end if;
  select * into v_plan from public.plans where id = s.plan_id;
  v_due := greatest(coalesce(s.paid_until, s.trial_ends), coalesce(s.trial_ends, s.paid_until));
  v_status := case
    when s.billing_exempt then 'free'
    when v_due is null then 'expired'
    when v_today <= v_due and s.paid_until is not null and s.paid_until >= v_today then 'active'
    when v_today <= v_due then 'trial'
    when v_today <= v_due + v_grace then 'past_due'
    else 'expired' end;
  return jsonb_build_object(
    'status', v_status,
    'plan', case when v_plan.id is null then null else jsonb_build_object('id', v_plan.id, 'name', v_plan.name, 'price', v_plan.price) end,
    'trial_ends', s.trial_ends,
    'paid_until', s.paid_until,
    'due_date', v_due,
    'days_left', case when v_due is null then null else v_due - v_today end,
    'grace_until', case when v_due is null then null else v_due + v_grace end);
end;
$$;

create or replace function public.store_blocked(p_store uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.subscription_of(p_store) ->> 'status' = 'expired', false);
$$;

-- Same as 0001, plus: nothing runs for a store whose subscription has expired.
create or replace function public.require_level(p_level integer)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  v_store uuid;
  v_level integer;
begin
  select c.store_id, c.level into v_store, v_level from public.app_context() c;
  if v_store is null then
    raise exception 'This device is not linked to a store' using errcode = '42501';
  end if;
  if public.store_blocked(v_store) then
    raise exception 'This store''s SarapPOS subscription has ended. The owner can renew it on the Subscription page.'
      using errcode = '42501';
  end if;
  if v_level < p_level then
    raise exception '%', case
      when v_level = -1 then 'Please log in with your PIN first'
      when p_level >= 3 then 'Only the owner can do this. Log in with the owner''s email account.'
      else 'You do not have permission for this' end
      using errcode = '42501';
  end if;
  return v_store;
end;
$$;

create or replace function public.require_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only the SarapPOS platform admin can do this' using errcode = '42501';
  end if;
end;
$$;

-- Same as 0003, plus the store's subscription.
create or replace function public.whoami()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ctx record;
  v_dev public.devices;
  v_store public.stores;
  v_emp public.employees;
  v_user record;
begin
  select id, email, coalesce(is_anonymous, false) as is_anonymous, email_confirmed_at into v_user from auth.users where id = auth.uid();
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
    'email_confirmed', v_user.email_confirmed_at is not null,
    'is_admin', public.is_platform_admin(),
    'can_sign_up', not coalesce(v_user.is_anonymous, true) and v_store.id is null
                   and coalesce((select signups_open from public.platform_settings), true),
    'device', case when v_dev.user_id is null then null else jsonb_build_object('name', v_dev.name, 'store_id', v_dev.store_id) end,
    'store', case when v_store.id is null then null else jsonb_build_object('id', v_store.id, 'slug', v_store.slug, 'name', v_store.name, 'active', v_store.active) end,
    'subscription', case when v_store.id is null then null else public.subscription_of(v_store.id) end,
    'employee', case when v_emp.id is null then null else public.employee_json(v_emp) end,
    'level', coalesce(v_ctx.level, -99),
    'via', v_ctx.via,
    'settings', case when v_store.id is null or not v_store.active then null else public.settings_of(v_store.id) end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Creating stores (platform admin, or self sign-up)
-- ---------------------------------------------------------------------------
create or replace function public.slug_for(p_name text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  v_base text := left(trim(both '-' from regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g')), 24);
  v_slug text;
begin
  if length(v_base) < 2 then v_base := 'store'; end if;
  v_slug := v_base;
  while exists (select 1 from public.stores where slug = v_slug) loop
    v_slug := v_base || '-' || substr(md5(random()::text), 1, 4);
  end loop;
  return v_slug;
end;
$$;

-- p = { name, slug?, business_type, currency?, owner_name, owner_email, pin, contact_phone?, notes?,
--       seed_sample?, ph_statutory?, plan_id?, trial_days?, billing_exempt? }
create or replace function public.create_store_internal(p jsonb, p_owner_user uuid, p_signup boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_store uuid;
  v_owner uuid;
  v_cfg public.platform_settings;
  v_slug text := lower(trim(coalesce(p ->> 'slug', '')));
  v_type text := coalesce(nullif(p ->> 'business_type', ''), 'other');
  v_plan uuid;
begin
  select * into v_cfg from public.platform_settings;
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Enter the store name'; end if;
  if v_slug = '' then
    v_slug := public.slug_for(p ->> 'name');
  elsif v_slug !~ '^[a-z0-9][a-z0-9-]{1,29}$' then
    raise exception 'The short name can only have small letters, numbers and dashes (2–30 characters)';
  elsif exists (select 1 from public.stores where slug = v_slug) then
    raise exception 'The short name “%” is already taken', v_slug;
  end if;
  if coalesce(trim(p ->> 'owner_name'), '') = '' then raise exception 'Enter the owner''s name'; end if;
  if coalesce(trim(p ->> 'owner_email'), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter the owner''s email address. They use it to log in to the back office.';
  end if;
  if not public.valid_pin(p ->> 'pin') then raise exception 'The owner PIN must be 4 to 8 digits'; end if;
  v_plan := coalesce(nullif(p ->> 'plan_id', '')::uuid, v_cfg.default_plan_id);
  if v_plan is not null and not exists (select 1 from public.plans where id = v_plan and (active or not p_signup)) then
    raise exception 'Choose a plan';
  end if;

  insert into public.stores (slug, name, contact_name, contact_phone, notes, plan_id, trial_ends, billing_exempt, created_by, signup)
  values (v_slug, trim(p ->> 'name'), trim(p ->> 'owner_name'), nullif(p ->> 'contact_phone', ''), nullif(p ->> 'notes', ''),
          v_plan,
          public.platform_today() + coalesce(nullif(p ->> 'trial_days', '')::integer, v_cfg.trial_days, 14),
          coalesce((p ->> 'billing_exempt')::boolean, false) and not p_signup,
          auth.uid(), p_signup)
  returning id into v_store;
  insert into public.store_private (store_id, pin_secret, join_code)
  values (v_store, encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'),
          public.new_join_code());
  insert into public.store_settings (store_id, data)
  values (v_store, jsonb_build_object('store_name', trim(p ->> 'name'), 'business_type', v_type,
          'currency', coalesce(nullif(p ->> 'currency', ''), v_cfg.currency, '₱'),
          'ph_statutory', coalesce((p ->> 'ph_statutory')::boolean, true)));
  insert into public.employees (store_id, user_id, name, role, position, email, phone, pay_type, rate, statutory, hired_at)
  values (v_store, p_owner_user, trim(p ->> 'owner_name'), 'owner', 'Owner', lower(trim(p ->> 'owner_email')),
          nullif(p ->> 'contact_phone', ''), 'monthly', 0, false, current_date)
  returning id into v_owner;
  insert into public.employee_secrets (employee_id, store_id, pin_hash) values (v_owner, v_store, public.pin_hash(v_store, p ->> 'pin'));
  if coalesce((p ->> 'seed_sample')::boolean, false) and v_type = 'coffee' then
    perform public.seed_coffee_menu(v_store);
  end if;
  return v_store;
end;
$$;

-- Self sign-up: a signed-in, confirmed email account creates its own store and becomes its owner.
create or replace function public.create_my_store(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user record;
  v_store uuid;
begin
  select id, email, email_confirmed_at, coalesce(is_anonymous, false) as anon into v_user from auth.users where id = auth.uid();
  if v_user.id is null or v_user.anon or v_user.email is null then
    raise exception 'Sign in with your email first';
  end if;
  if v_user.email_confirmed_at is null then
    raise exception 'Confirm your email first: open the link we sent you';
  end if;
  if not coalesce((select signups_open from public.platform_settings), true) then
    raise exception 'New sign-ups are closed at the moment. Please contact SarapPOS.';
  end if;
  if exists (select 1 from public.employees where user_id = v_user.id) then
    raise exception 'This email already belongs to a store';
  end if;
  v_store := public.create_store_internal(
    (p - 'slug' - 'plan_id' - 'trial_days' - 'billing_exempt' - 'notes')
      || jsonb_build_object('owner_email', v_user.email, 'plan_id', p ->> 'plan_id'),
    v_user.id, true);
  return public.whoami();
end;
$$;

-- ---------------------------------------------------------------------------
-- Platform console
-- ---------------------------------------------------------------------------
create or replace function public.store_stats(p_store uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
      'gross', round(coalesce(sum(case when kind = 'sale' then total end), 0), 2),
      'refunds', round(coalesce(sum(case when kind = 'refund' then -total end), 0), 2),
      'net', round(coalesce(sum(total), 0), 2),
      'tickets', count(*) filter (where kind = 'sale'),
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
      'subscription', public.subscription_of(s.id),
      'last_payment', (select to_jsonb(x) from public.payments x where x.store_id = s.id order by x.created_at desc limit 1),
      'stats', public.store_stats(s.id, p_from, p_to))
    from public.stores s join public.store_private sp on sp.store_id = s.id
   where s.id = p_store;
$$;

-- Everything the platform console shows: stores, plans, settings and payments in the date range.
create or replace function public.platform_overview(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return jsonb_build_object(
    'stores', coalesce((select jsonb_agg(public.store_json(id, p_from, p_to) order by active desc, created_at desc) from public.stores), '[]'::jsonb),
    'plans', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('stores', (select count(*) from public.stores s where s.plan_id = p.id))
                                         order by p.sort, p.price) from public.plans p), '[]'::jsonb),
    'settings', (select to_jsonb(c) - 'id' from public.platform_settings c),
    'payments', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('store_name', s.name) order by x.created_at desc)
                            from public.payments x join public.stores s on s.id = x.store_id
                           where x.created_at >= coalesce(p_from, '-infinity') and x.created_at < coalesce(p_to, 'infinity')), '[]'::jsonb),
    'today', public.platform_today());
end;
$$;

create or replace function public.platform_create_store(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid;
begin
  perform public.require_admin();
  v_store := public.create_store_internal(p, null, false);
  return public.store_json(v_store);   -- a separate statement, so it sees the new rows
end;
$$;

create or replace function public.platform_update_store(p_store uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  if p ? 'plan_id' and nullif(p ->> 'plan_id', '') is not null
     and not exists (select 1 from public.plans where id = (p ->> 'plan_id')::uuid) then
    raise exception 'Choose a plan';
  end if;
  update public.stores set
    name = coalesce(nullif(trim(p ->> 'name'), ''), name),
    active = coalesce((p ->> 'active')::boolean, active),
    contact_name = case when p ? 'contact_name' then nullif(p ->> 'contact_name', '') else contact_name end,
    contact_phone = case when p ? 'contact_phone' then nullif(p ->> 'contact_phone', '') else contact_phone end,
    notes = case when p ? 'notes' then nullif(p ->> 'notes', '') else notes end,
    plan_id = case when p ? 'plan_id' then nullif(p ->> 'plan_id', '')::uuid else plan_id end,
    trial_ends = case when p ? 'trial_ends' then nullif(p ->> 'trial_ends', '')::date else trial_ends end,
    paid_until = case when p ? 'paid_until' then nullif(p ->> 'paid_until', '')::date else paid_until end,
    billing_exempt = coalesce((p ->> 'billing_exempt')::boolean, billing_exempt)
  where id = p_store;
  if not found then raise exception 'Store not found'; end if;
  return public.store_json(p_store);
end;
$$;

-- For an owner who forgot their PIN. Signs that owner out of every device.
create or replace function public.platform_set_owner_pin(p_store uuid, p_pin text)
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

-- Records a payment and extends the store's paid-until date by p.months months.
-- The new period starts the day after the current paid/trial period ends, or
-- today if that has already passed.  p = { amount, months, method?, reference?, note? }
create or replace function public.platform_record_payment(p_store uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.stores;
  v_months integer := coalesce(nullif(p ->> 'months', '')::integer, 1);
  v_from date;
  v_to date;
begin
  perform public.require_admin();
  select * into s from public.stores where id = p_store for update;
  if s.id is null then raise exception 'Store not found'; end if;
  if v_months not between 1 and 36 then raise exception 'Months must be 1 to 36'; end if;
  if coalesce(nullif(p ->> 'amount', '')::numeric, -1) < 0 then raise exception 'Enter the amount paid'; end if;
  v_from := greatest(public.platform_today(), greatest(coalesce(s.paid_until, s.trial_ends), coalesce(s.trial_ends, s.paid_until)) + 1);
  v_to := (v_from + make_interval(months => v_months))::date - 1;
  insert into public.payments (store_id, amount, months, period_from, period_to, method, reference, note, recorded_by)
  values (p_store, (p ->> 'amount')::numeric, v_months, v_from, v_to, nullif(trim(p ->> 'method'), ''),
          nullif(trim(p ->> 'reference'), ''), nullif(trim(p ->> 'note'), ''), auth.uid());
  update public.stores set paid_until = v_to, active = true where id = p_store;
  return public.store_json(p_store);
end;
$$;

-- Removes a payment recorded by mistake and moves paid-until back to the previous payment.
create or replace function public.platform_delete_payment(p_payment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid;
begin
  perform public.require_admin();
  delete from public.payments where id = p_payment returning store_id into v_store;
  if v_store is null then raise exception 'Payment not found'; end if;
  update public.stores set paid_until = (select max(period_to) from public.payments where store_id = v_store) where id = v_store;
  return public.store_json(v_store);
end;
$$;

create or replace function public.platform_save_plan(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  perform public.require_admin();
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Give the plan a name'; end if;
  if coalesce(nullif(p ->> 'price', '')::numeric, -1) < 0 then raise exception 'Enter the monthly price'; end if;
  if v_id is null then
    insert into public.plans (name, price, description, active, sort)
    values (trim(p ->> 'name'), (p ->> 'price')::numeric, nullif(trim(p ->> 'description'), ''),
            coalesce((p ->> 'active')::boolean, true), coalesce(nullif(p ->> 'sort', '')::integer, 0))
    returning id into v_id;
  else
    update public.plans set name = trim(p ->> 'name'), price = (p ->> 'price')::numeric,
      description = nullif(trim(p ->> 'description'), ''), active = coalesce((p ->> 'active')::boolean, active),
      sort = coalesce(nullif(p ->> 'sort', '')::integer, sort)
    where id = v_id;
    if not found then raise exception 'Plan not found'; end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.platform_save_settings(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  if p ? 'timezone' and not exists (select 1 from pg_timezone_names where name = p ->> 'timezone') then
    raise exception 'Unknown time zone';
  end if;
  update public.platform_settings set
    trial_days = coalesce(nullif(p ->> 'trial_days', '')::integer, trial_days),
    grace_days = coalesce(nullif(p ->> 'grace_days', '')::integer, grace_days),
    default_plan_id = case when p ? 'default_plan_id' then nullif(p ->> 'default_plan_id', '')::uuid else default_plan_id end,
    signups_open = coalesce((p ->> 'signups_open')::boolean, signups_open),
    timezone = coalesce(nullif(p ->> 'timezone', ''), timezone),
    currency = coalesce(nullif(p ->> 'currency', ''), currency),
    payment_instructions = case when p ? 'payment_instructions' then coalesce(p ->> 'payment_instructions', '') else payment_instructions end,
    updated_at = now()
  where id;   -- the single row (Supabase rejects UPDATE without WHERE)
  return (select to_jsonb(c) - 'id' from public.platform_settings c);
end;
$$;

-- Owners and admins can see and rotate join codes (0005 used the old admin message).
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
-- The store owner's view of the subscription (works even when it has expired)
-- ---------------------------------------------------------------------------
create or replace function public.my_subscription()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ctx record;
begin
  select * into v_ctx from public.app_context();
  if v_ctx.store_id is null then raise exception 'This device is not linked to a store' using errcode = '42501'; end if;
  if v_ctx.level < 3 then
    raise exception 'Only the owner can do this. Log in with the owner''s email account.' using errcode = '42501';
  end if;
  return public.subscription_of(v_ctx.store_id) || jsonb_build_object(
    'payment_instructions', (select payment_instructions from public.platform_settings),
    'currency', (select currency from public.platform_settings),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'description', description) order by sort, price)
                         from public.plans where active), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(x) - 'recorded_by' order by x.created_at desc)
                            from public.payments x where x.store_id = v_ctx.store_id), '[]'::jsonb));
end;
$$;

-- Plans a new store can choose when signing up.
create or replace function public.signup_options()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'signups_open', c.signups_open, 'trial_days', c.trial_days, 'currency', c.currency, 'default_plan_id', c.default_plan_id,
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'description', description) order by sort, price)
                         from public.plans where active), '[]'::jsonb))
  from public.platform_settings c;
$$;

-- Existing stores start a trial now and get the default plan.
update public.stores
   set plan_id = (select default_plan_id from public.platform_settings),
       trial_ends = public.platform_today() + (select trial_days from public.platform_settings)
 where trial_ends is null;

-- ---------------------------------------------------------------------------
-- Security for the new tables and functions
-- ---------------------------------------------------------------------------
alter table public.plans enable row level security;
alter table public.platform_settings enable row level security;
alter table public.payments enable row level security;

revoke all on public.plans, public.platform_settings, public.payments from anon, authenticated;
grant select on public.payments to authenticated;
create policy payments_select on public.payments for select to authenticated
  using (store_id = public.app_store() and public.app_level() >= 3);
-- plans and platform_settings: read through signup_options / my_subscription / platform_overview only.

revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.app_store(), public.app_level(), public.app_employee(), public.is_platform_admin()
  to authenticated;

grant execute on function
  public.whoami(), public.enroll_device(text, text), public.unenroll_device(), public.pin_login(text), public.pin_logout(),
  public.claim_invites(), public.create_my_store(jsonb), public.signup_options(), public.my_subscription(),
  public.save_item(jsonb), public.save_modifier_group(jsonb), public.adjust_stock(uuid, text, numeric, text, text),
  public.list_customers(text),
  public.create_sale(jsonb), public.get_sale(uuid), public.list_sales(timestamptz, timestamptz, text),
  public.refund_sale(uuid, jsonb, boolean, text),
  public.shift_current(), public.shift_open(numeric), public.shift_cash(text, numeric, text),
  public.shift_close(numeric, text), public.shift_list(),
  public.list_employees(), public.save_employee(jsonb), public.enroll_face(uuid, jsonb, text), public.remove_face(uuid),
  public.timeclock_status(), public.timeclock_identify(jsonb), public.timeclock_punch(jsonb),
  public.list_attendance(timestamptz, timestamptz, uuid, boolean), public.save_attendance(jsonb),
  public.report_summary(timestamptz, timestamptz, integer),
  public.platform_overview(timestamptz, timestamptz), public.platform_create_store(jsonb),
  public.platform_update_store(uuid, jsonb), public.platform_set_owner_pin(uuid, text),
  public.platform_record_payment(uuid, jsonb), public.platform_delete_payment(uuid),
  public.platform_save_plan(jsonb), public.platform_save_settings(jsonb),
  public.store_join_code(uuid), public.rotate_join_code(uuid)
  to authenticated;
