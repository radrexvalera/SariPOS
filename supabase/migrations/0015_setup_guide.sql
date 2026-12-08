-- 0015_setup_guide.sql
-- The setup guide: a checklist that walks a new store from sign-up to its
-- first sale (and, with HRIS, its first payroll). Most steps tick themselves
-- from the store's data (setup_progress); optional or unmeasurable steps are
-- ticked or skipped by hand and kept in store_setup.

create table public.store_setup (
  store_id   uuid primary key references public.stores (id) on delete cascade,
  done       text[] not null default '{}',     -- steps ticked or skipped by hand
  hidden     boolean not null default false,   -- the owner closed the guide
  updated_at timestamptz not null default now()
);
alter table public.store_setup enable row level security;   -- only through the functions below
revoke all on public.store_setup from anon, authenticated;

create or replace function public.setup_progress()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_settings jsonb := public.settings_of(v_store);
  v_setup public.store_setup;
begin
  select * into v_setup from public.store_setup where store_id = v_store;
  return jsonb_build_object(
    'details',       coalesce(nullif(trim(v_settings ->> 'address'), ''), nullif(trim(v_settings ->> 'phone'), '')) is not null,
    'categories',    (select count(*) from public.categories where store_id = v_store),
    'items',         (select count(*) from public.items where store_id = v_store),
    'modifiers',     (select count(*) from public.modifier_groups where store_id = v_store),
    'discounts',     (select count(*) from public.discounts where store_id = v_store),
    'employees',     (select count(*) from public.employees where store_id = v_store and active and role <> 'owner'),
    'rates',         (select count(*) from public.employees where store_id = v_store and active and rate > 0),
    'faces',         (select count(*) from public.employees where store_id = v_store and active and face_enrolled),
    'devices',       (select count(*) from public.devices where store_id = v_store),
    'sales',         (select count(*) from public.sales where store_id = v_store),
    'closed_shifts', (select count(*) from public.shifts where store_id = v_store and closed_at is not null),
    'attendance',    (select count(*) from public.attendance where store_id = v_store),
    'payroll_runs',  (select count(*) from public.payroll_runs where store_id = v_store),
    'done',          to_jsonb(coalesce(v_setup.done, '{}')),
    'hidden',        coalesce(v_setup.hidden, false));
end;
$$;

-- p = {done?: [step ids], hidden?: boolean}
create or replace function public.setup_guide_save(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_done text[];
begin
  if p ? 'done' then
    if jsonb_typeof(p -> 'done') <> 'array' or jsonb_array_length(p -> 'done') > 50 then raise exception 'Invalid steps'; end if;
    select coalesce(array_agg(distinct left(x, 40)), '{}') into v_done from jsonb_array_elements_text(p -> 'done') x;
  end if;
  insert into public.store_setup (store_id, done, hidden)
  values (v_store, coalesce(v_done, '{}'), coalesce((p ->> 'hidden')::boolean, false))
  on conflict (store_id) do update
     set done = coalesce(v_done, store_setup.done),
         hidden = coalesce((p ->> 'hidden')::boolean, store_setup.hidden),
         updated_at = now();
end;
$$;

revoke execute on function public.setup_progress(), public.setup_guide_save(jsonb) from public, anon;
grant execute on function public.setup_progress(), public.setup_guide_save(jsonb) to authenticated;
