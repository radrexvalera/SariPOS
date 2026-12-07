-- 0009_hris_plans.sql
-- HRIS is part of the plan. Two plans to start with:
--   POS          ₱599/month: register, sales, inventory, customers, staff PINs
--   POS + HRIS   ₱799/month: the above plus face time clock, attendance and payroll
-- A store whose plan has no HRIS cannot punch, enroll faces, edit attendance
-- or run payroll (enforced here, not only hidden in the app). Stores that are
-- never billed get everything.

alter table public.plans add column hris boolean not null default true;

-- The placeholder plan from 0008 becomes "POS + HRIS"; add "POS".
update public.plans
   set name = 'POS + HRIS', price = 799, hris = true, sort = 2,
       description = 'Everything in POS, plus face time clock, attendance and payroll'
 where name = 'Standard' and price = 499;
insert into public.plans (name, price, description, hris, sort)
select 'POS', 599, 'Register, sales reports, inventory, customers and staff PINs', false, 1
 where not exists (select 1 from public.plans where name = 'POS');

-- ---------------------------------------------------------------------------
-- Does a store's plan include HRIS?
-- ---------------------------------------------------------------------------
create or replace function public.store_has_hris(p_store uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select s.billing_exempt or coalesce(p.hris, true)
                     from public.stores s left join public.plans p on p.id = s.plan_id
                    where s.id = p_store), false);
$$;

-- For RLS: the caller's store.
create or replace function public.app_hris()
returns boolean language sql stable security definer set search_path = public as $$
  select public.store_has_hris(public.app_store());
$$;

create or replace function public.hris_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.store_has_hris(new.store_id) then
    raise exception 'Time clock, attendance and payroll are not in this store''s plan. The owner can upgrade to POS + HRIS on the Subscription page.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger attendance_hris before insert or update on public.attendance
  for each row execute function public.hris_guard();
create trigger face_samples_hris before insert or update on public.face_samples
  for each row execute function public.hris_guard();
create trigger payroll_runs_hris before insert or update on public.payroll_runs
  for each row execute function public.hris_guard();
create trigger payroll_items_hris before insert or update on public.payroll_items
  for each row execute function public.hris_guard();

-- Reading attendance and payroll also needs HRIS (restrictive: ANDed with the 0006 policies).
create policy attendance_hris on public.attendance as restrictive for all to authenticated
  using ((select public.app_hris()));
create policy payroll_runs_hris on public.payroll_runs as restrictive for all to authenticated
  using ((select public.app_hris()));
create policy payroll_items_hris on public.payroll_items as restrictive for all to authenticated
  using ((select public.app_hris()));

-- ---------------------------------------------------------------------------
-- Subscription and plan views now say whether HRIS is included
-- ---------------------------------------------------------------------------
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
    'plan', case when v_plan.id is null then null
                 else jsonb_build_object('id', v_plan.id, 'name', v_plan.name, 'price', v_plan.price, 'hris', v_plan.hris) end,
    'hris', public.store_has_hris(p_store),
    'trial_ends', s.trial_ends,
    'paid_until', s.paid_until,
    'due_date', v_due,
    'days_left', case when v_due is null then null else v_due - v_today end,
    'grace_until', case when v_due is null then null else v_due + v_grace end);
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
    insert into public.plans (name, price, description, active, sort, hris)
    values (trim(p ->> 'name'), (p ->> 'price')::numeric, nullif(trim(p ->> 'description'), ''),
            coalesce((p ->> 'active')::boolean, true), coalesce(nullif(p ->> 'sort', '')::integer, 0),
            coalesce((p ->> 'hris')::boolean, true))
    returning id into v_id;
  else
    update public.plans set name = trim(p ->> 'name'), price = (p ->> 'price')::numeric,
      description = nullif(trim(p ->> 'description'), ''), active = coalesce((p ->> 'active')::boolean, active),
      sort = coalesce(nullif(p ->> 'sort', '')::integer, sort), hris = coalesce((p ->> 'hris')::boolean, hris)
    where id = v_id;
    if not found then raise exception 'Plan not found'; end if;
  end if;
  return v_id;
end;
$$;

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
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'description', description, 'hris', hris) order by sort, price)
                         from public.plans where active), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(x) - 'recorded_by' order by x.created_at desc)
                            from public.payments x where x.store_id = v_ctx.store_id), '[]'::jsonb));
end;
$$;

create or replace function public.signup_options()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'signups_open', c.signups_open, 'trial_days', c.trial_days, 'currency', c.currency, 'default_plan_id', c.default_plan_id,
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'description', description, 'hris', hris) order by sort, price)
                         from public.plans where active), '[]'::jsonb))
  from public.platform_settings c;
$$;

-- ---------------------------------------------------------------------------
-- Privileges: new functions default to PUBLIC execute; replaced ones keep theirs.
-- ---------------------------------------------------------------------------
revoke execute on function public.store_has_hris(uuid), public.app_hris(), public.hris_guard()
  from public, anon, authenticated;
grant execute on function public.app_hris() to authenticated;   -- used by the RLS policies above
