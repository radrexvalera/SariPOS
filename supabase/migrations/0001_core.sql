-- 0001_core.sql
-- Stores (tenants), the landlord account, devices, employees and the
-- per-request context (which store and which role the caller has).
--
-- Who can call what:
--   * Landlord: an email account listed in platform_admins (the first account
--     that signs up). Manages stores through the landlord_* RPCs.
--   * Owner / staff with an email account: employees.user_id = auth.uid().
--     Full access at their role's level.
--   * Shared device (phone/tablet at the counter): an anonymous Supabase user
--     enrolled into a store with the store's secret join code. Without a PIN
--     it can only run the time clock; after a PIN login it acts as that
--     employee, capped at manager level (payroll and settings need email).

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Stores
-- ---------------------------------------------------------------------------
create table public.stores (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,29}$'),
  name          text not null check (length(trim(name)) > 0),
  active        boolean not null default true,
  contact_name  text,
  contact_phone text,
  rent_percent  numeric(5,2) not null default 0 check (rent_percent between 0 and 100),
  notes         text,
  created_at    timestamptz not null default now()
);

-- Secrets and counters. RLS is on with no policies: only SECURITY DEFINER
-- functions can read this table.
create table public.store_private (
  store_id    uuid primary key references public.stores (id) on delete cascade,
  pin_secret  text not null,
  join_code   text not null unique,
  receipt_seq integer not null default 0
);

create table public.store_settings (
  store_id   uuid primary key references public.stores (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create trigger store_settings_set_updated_at before update on public.store_settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Landlord (platform admin). The first non-anonymous account becomes landlord.
-- ---------------------------------------------------------------------------
create table public.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('public.platform_admins.first'));
  if not exists (select 1 from public.platform_admins) then
    insert into public.platform_admins (user_id) values (new.id);
  end if;
  return new;
end;
$$;

create trigger on_auth_user_created_saripos
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Employees
-- ---------------------------------------------------------------------------
create table public.employees (
  id             uuid primary key default gen_random_uuid(),
  store_id       uuid not null references public.stores (id) on delete cascade,
  user_id        uuid unique references auth.users (id) on delete set null,
  name           text not null check (length(trim(name)) > 0),
  role           text not null default 'cashier' check (role in ('owner', 'manager', 'cashier', 'staff')),
  position       text,
  email          text,
  phone          text,
  pay_type       text not null default 'daily' check (pay_type in ('hourly', 'daily', 'monthly')),
  rate           numeric(12,2) not null default 0,
  allowance      numeric(12,2) not null default 0,
  schedule_start text not null default '08:00',
  schedule_end   text not null default '17:00',
  work_days      text not null default '1,2,3,4,5,6',
  face_photo     text,
  face_enrolled  boolean not null default false,
  sss_no text, philhealth_no text, pagibig_no text, tin text,
  statutory      boolean not null default true,
  hired_at       date,
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);
create index employees_store on public.employees (store_id);

-- PIN hashes and face signatures never leave the database.
create table public.employee_secrets (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  store_id    uuid not null references public.stores (id) on delete cascade,
  pin_hash    text not null,
  unique (store_id, pin_hash)
);

create table public.face_samples (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  store_id    uuid not null references public.stores (id) on delete cascade,
  embedding   real[] not null check (array_length(embedding, 1) = 128)
);
create index face_samples_store on public.face_samples (store_id);

-- ---------------------------------------------------------------------------
-- Devices: one anonymous Supabase user per phone/tablet, enrolled in a store.
-- ---------------------------------------------------------------------------
create table public.devices (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  store_id     uuid not null references public.stores (id) on delete cascade,
  name         text,
  employee_id  uuid references public.employees (id) on delete set null,
  signed_in_at timestamptz,
  last_seen    timestamptz,
  created_at   timestamptz not null default now()
);
create index devices_store on public.devices (store_id);

-- Wrong-PIN counter per signed-in user (device or account). 8 misses lock PIN
-- entry for 5 minutes. A PIN only works on an enrolled device, so an attacker
-- cannot dodge this by creating new anonymous users.
create table public.pin_attempts (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  failed       integer not null default 0,
  locked_until timestamptz
);

-- ---------------------------------------------------------------------------
-- Context helpers (used by RLS policies and RPCs)
-- ---------------------------------------------------------------------------
create or replace function public.role_level(p_role text)
returns integer language sql immutable set search_path = public as $$
  select case p_role when 'owner' then 3 when 'manager' then 2 when 'cashier' then 1 when 'staff' then 0 else -1 end;
$$;

-- (store_id, employee_id, level, via) for the caller, or no row.
-- level: 3 owner, 2 manager, 1 cashier, 0 staff, -1 enrolled device without PIN login.
create or replace function public.app_context()
returns table (store_id uuid, employee_id uuid, level integer, via text)
language sql stable security definer set search_path = public as $$
  select x.store_id, x.employee_id, x.level, x.via from (
    select e.store_id, e.id as employee_id, public.role_level(e.role) as level, 'account'::text as via, 1 as pref
      from public.employees e join public.stores s on s.id = e.store_id
     where e.user_id = auth.uid() and e.active and s.active
    union all
    select d.store_id, e.id,
           case when e.id is null then -1 else least(2, public.role_level(e.role)) end,
           'device', 2
      from public.devices d
      join public.stores s on s.id = d.store_id
      left join public.employees e on e.id = d.employee_id and e.active and e.store_id = d.store_id
     where d.user_id = auth.uid() and s.active
  ) x
  order by x.pref
  limit 1;
$$;

create or replace function public.app_store()
returns uuid language sql stable security definer set search_path = public as $$
  select store_id from public.app_context();
$$;

create or replace function public.app_employee()
returns uuid language sql stable security definer set search_path = public as $$
  select employee_id from public.app_context();
$$;

create or replace function public.app_level()
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select level from public.app_context()), -99);
$$;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

-- Raises unless the caller works in a store at (at least) the given level.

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

-- Deterministic keyed hash, so a PIN can be looked up within its store.
create or replace function public.pin_hash(p_store uuid, p_pin text)
returns text language sql stable security definer set search_path = public as $$
  select encode(sha256(convert_to(sp.pin_secret || ':' || p_pin, 'UTF8')), 'hex')
    from public.store_private sp where sp.store_id = p_store;
$$;

create or replace function public.valid_pin(p_pin text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_pin ~ '^[0-9]{4,8}$', false);
$$;

-- Readable join code, e.g. K7QX9-3MD2P (about 50 random bits).
create or replace function public.new_join_code()
returns text language plpgsql volatile set search_path = public as $$
declare
  v_alpha constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  -- Bytes 0-5 of a v4 UUID are fully random (the version/variant bits come later).
  v_bytes bytea := substring(decode(replace(gen_random_uuid()::text, '-', ''), 'hex') from 1 for 6)
                || substring(decode(replace(gen_random_uuid()::text, '-', ''), 'hex') from 1 for 6);
  v_out text := '';
begin
  for i in 0..9 loop
    v_out := v_out || substr(v_alpha, (get_byte(v_bytes, i) % length(v_alpha)) + 1, 1);
    if i = 4 then v_out := v_out || '-'; end if;
  end loop;
  return v_out;
end;
$$;
