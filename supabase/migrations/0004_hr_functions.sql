-- 0004_hr_functions.sql
-- Employees, face enrollment, time clock, attendance and the sales report.
-- Late/worked/overtime minutes are computed in the browser with
-- shared/payroll.js (analyseRecord), from the schedule fields returned here.

-- ---------------------------------------------------------------------------
-- Employees
-- ---------------------------------------------------------------------------
create or replace function public.clock_state(p_employee uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('clocked_in', a.id is not null, 'since', a.clock_in)
    from (select 1) one
    left join lateral (
      select id, clock_in from public.attendance
       where employee_id = p_employee and clock_out is null and clock_in > now() - interval '18 hours'
       order by clock_in desc limit 1) a on true;
$$;

create or replace function public.list_employees()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public.employee_json(e) || public.clock_state(e.id) order by e.active desc, e.name), '[]'::jsonb)
    from public.employees e where e.store_id = public.require_level(2);
$$;

create or replace function public.save_employee(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_level integer := public.app_level();
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_old public.employees;
  v_role text;
  v_active boolean;
  v_email text;
  v_pin text := nullif(p ->> 'pin', '');
  v_days text;
begin
  if v_id is not null then
    select * into v_old from public.employees where id = v_id and store_id = v_store;
    if v_old.id is null then raise exception 'Employee not found'; end if;
  end if;
  v_role := coalesce(nullif(p ->> 'role', ''), v_old.role, 'staff');
  if v_role not in ('owner', 'manager', 'cashier', 'staff') then raise exception 'Invalid role'; end if;
  if v_level < 3 and (public.role_level(v_role) >= 2 or public.role_level(v_old.role) >= 2) then
    raise exception 'Only the owner can manage owners and managers (log in with the owner''s email account)';
  end if;
  v_active := coalesce((p ->> 'active')::boolean, v_old.active, true);
  if v_old.role = 'owner' and v_old.active and (v_role <> 'owner' or not v_active)
     and (select count(*) from public.employees where store_id = v_store and role = 'owner' and active) <= 1 then
    raise exception 'There must be at least one active owner';
  end if;
  if coalesce(trim(coalesce(p ->> 'name', v_old.name)), '') = '' then raise exception 'Name is required'; end if;
  v_email := nullif(lower(trim(coalesce(p ->> 'email', v_old.email, ''))), '');
  if v_old.user_id = auth.uid() and v_email is distinct from lower(v_old.email) then
    raise exception 'You cannot change the email you log in with here';
  end if;
  if v_id is null and v_pin is null then raise exception 'Set a PIN for the new employee'; end if;
  if v_pin is not null then
    if not public.valid_pin(v_pin) then raise exception 'PIN must be 4 to 8 digits'; end if;
    if exists (select 1 from public.employee_secrets where store_id = v_store and pin_hash = public.pin_hash(v_store, v_pin)
               and employee_id is distinct from v_id) then
      raise exception 'That PIN is already used by another employee';
    end if;
  end if;
  v_days := case when jsonb_typeof(p -> 'work_days') = 'array'
                 then (select string_agg(x, ',') from jsonb_array_elements_text(p -> 'work_days') x)
                 else coalesce(p ->> 'work_days', v_old.work_days, '1,2,3,4,5,6') end;

  if v_id is null then
    insert into public.employees (store_id, name, role, position, email, phone, pay_type, rate, allowance, schedule_start, schedule_end,
      work_days, sss_no, philhealth_no, pagibig_no, tin, statutory, hired_at, active)
    values (v_store, trim(p ->> 'name'), v_role, nullif(p ->> 'position', ''), v_email, nullif(p ->> 'phone', ''),
      coalesce(nullif(p ->> 'pay_type', ''), 'daily'), coalesce(nullif(p ->> 'rate', '')::numeric, 0), coalesce(nullif(p ->> 'allowance', '')::numeric, 0),
      coalesce(nullif(p ->> 'schedule_start', ''), '08:00'), coalesce(nullif(p ->> 'schedule_end', ''), '17:00'), v_days,
      nullif(p ->> 'sss_no', ''), nullif(p ->> 'philhealth_no', ''), nullif(p ->> 'pagibig_no', ''), nullif(p ->> 'tin', ''),
      coalesce((p ->> 'statutory')::boolean, true), nullif(p ->> 'hired_at', '')::date, v_active)
    returning id into v_id;
  else
    update public.employees set
      name = trim(coalesce(p ->> 'name', name)), role = v_role,
      position = case when p ? 'position' then nullif(p ->> 'position', '') else position end,
      email = v_email,
      -- A new email address must be claimed again by its owner.
      user_id = case when v_email is distinct from lower(email) then null else user_id end,
      phone = case when p ? 'phone' then nullif(p ->> 'phone', '') else phone end,
      pay_type = coalesce(nullif(p ->> 'pay_type', ''), pay_type),
      rate = coalesce(nullif(p ->> 'rate', '')::numeric, rate),
      allowance = coalesce(nullif(p ->> 'allowance', '')::numeric, allowance),
      schedule_start = coalesce(nullif(p ->> 'schedule_start', ''), schedule_start),
      schedule_end = coalesce(nullif(p ->> 'schedule_end', ''), schedule_end),
      work_days = v_days,
      sss_no = case when p ? 'sss_no' then nullif(p ->> 'sss_no', '') else sss_no end,
      philhealth_no = case when p ? 'philhealth_no' then nullif(p ->> 'philhealth_no', '') else philhealth_no end,
      pagibig_no = case when p ? 'pagibig_no' then nullif(p ->> 'pagibig_no', '') else pagibig_no end,
      tin = case when p ? 'tin' then nullif(p ->> 'tin', '') else tin end,
      statutory = coalesce((p ->> 'statutory')::boolean, statutory),
      hired_at = case when p ? 'hired_at' then nullif(p ->> 'hired_at', '')::date else hired_at end,
      active = v_active
    where id = v_id;
    if not v_active then
      update public.devices set employee_id = null where employee_id = v_id;
    end if;
  end if;
  if v_pin is not null then
    insert into public.employee_secrets (employee_id, store_id, pin_hash) values (v_id, v_store, public.pin_hash(v_store, v_pin))
    on conflict (employee_id) do update set pin_hash = excluded.pin_hash;
  end if;
  return (select public.employee_json(e) from public.employees e where e.id = v_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Face recognition (128-number descriptors from face-api.js, Euclidean distance)
-- ---------------------------------------------------------------------------
create or replace function public.face_match(p_store uuid, p_descriptor real[])
returns table (employee_id uuid, distance double precision)
language sql stable security definer set search_path = public as $$
  select s.employee_id, sqrt(sum((u.a - u.b) * (u.a - u.b))) as distance
    from public.face_samples s
    join public.employees e on e.id = s.employee_id and e.active
    cross join lateral unnest(s.embedding, p_descriptor) as u(a, b)
   where s.store_id = p_store
   group by s.id, s.employee_id
   order by distance
   limit 1;
$$;

create or replace function public.to_descriptor(p jsonb)
returns real[] language plpgsql immutable set search_path = public as $$
declare
  v real[];
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> 128 then
    raise exception 'Invalid face data';
  end if;
  select array_agg(x::real order by o) into v from jsonb_array_elements_text(p) with ordinality t(x, o);
  return v;
end;
$$;

create or replace function public.enroll_face(p_employee uuid, p_descriptors jsonb, p_photo text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_threshold numeric := coalesce((public.settings_of(v_store) ->> 'face_threshold')::numeric, 0.5);
  v_emp public.employees;
  v_clash record;
  v_d jsonb;
begin
  select * into v_emp from public.employees where id = p_employee and store_id = v_store;
  if v_emp.id is null then raise exception 'Employee not found'; end if;
  if jsonb_typeof(p_descriptors) <> 'array' or jsonb_array_length(p_descriptors) = 0 then
    raise exception 'Face samples are missing';
  end if;
  -- Refuse a face that already belongs to someone else.
  select * into v_clash from public.face_match(v_store, public.to_descriptor(p_descriptors -> 0));
  if v_clash.employee_id is not null and v_clash.employee_id <> p_employee and v_clash.distance <= v_threshold then
    raise exception 'This face is already enrolled for %', (select name from public.employees where id = v_clash.employee_id);
  end if;
  delete from public.face_samples where employee_id = p_employee;
  for v_d in select x from jsonb_array_elements(p_descriptors) x loop
    insert into public.face_samples (employee_id, store_id, embedding) values (p_employee, v_store, public.to_descriptor(v_d));
  end loop;
  update public.employees set face_enrolled = true, face_photo = coalesce(nullif(p_photo, ''), face_photo) where id = p_employee
  returning * into v_emp;
  return public.employee_json(v_emp);
end;
$$;

create or replace function public.remove_face(p_employee uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
begin
  delete from public.face_samples where employee_id = p_employee and store_id = v_store;
  update public.employees set face_enrolled = false where id = p_employee and store_id = v_store;
end;
$$;

-- ---------------------------------------------------------------------------
-- Time clock kiosk: works on an enrolled device without a PIN login.
-- ---------------------------------------------------------------------------
create or replace function public.kiosk_employee(p_employee uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', e.id, 'name', e.name, 'position', e.position, 'face_photo', e.face_photo,
           'schedule_start', e.schedule_start, 'schedule_end', e.schedule_end, 'work_days', e.work_days, 'hired_at', e.hired_at)
         || public.clock_state(e.id)
    from public.employees e where e.id = p_employee;
$$;

create or replace function public.timeclock_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(-1);
begin
  return jsonb_build_object(
    'on_duty', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'position', e.position, 'face_photo', e.face_photo, 'clock_in', a.clock_in) order by a.clock_in)
        from public.attendance a join public.employees e on e.id = a.employee_id
       where a.store_id = v_store and a.clock_out is null and a.clock_in > now() - interval '18 hours'), '[]'::jsonb),
    'enrolled', (select count(*) from public.employees where store_id = v_store and active and face_enrolled));
end;
$$;

create or replace function public.timeclock_identify(p_descriptor jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(-1);
  v_threshold numeric := coalesce((public.settings_of(v_store) ->> 'face_threshold')::numeric, 0.5);
  v_m record;
begin
  select * into v_m from public.face_match(v_store, public.to_descriptor(p_descriptor));
  if v_m.employee_id is null or v_m.distance > v_threshold then
    return jsonb_build_object('match', null);
  end if;
  return jsonb_build_object('match', public.kiosk_employee(v_m.employee_id), 'confidence', round((1 - v_m.distance) * 100));
end;
$$;

-- p = {method: 'face'|'pin', descriptor?, pin?, employee_id?, photo? (storage path)}
-- Returns {ok, error?, action, time, employee, record}. A wrong PIN returns ok=false
-- (not an exception) so the lockout counter is kept.
create or replace function public.timeclock_punch(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(-1);
  v_settings jsonb := public.settings_of(v_store);
  v_method text := case when p ->> 'method' = 'face' then 'face' else 'pin' end;
  v_emp public.employees;
  v_m record;
  v_open public.attendance;
  v_last timestamptz;
  v_photo text := nullif(p ->> 'photo', '');
  v_rec public.attendance;
  v_action text;
begin
  if v_method = 'face' then
    select * into v_m from public.face_match(v_store, public.to_descriptor(p -> 'descriptor'));
    if v_m.employee_id is null or v_m.distance > coalesce((v_settings ->> 'face_threshold')::numeric, 0.5)
       or (nullif(p ->> 'employee_id', '') is not null and v_m.employee_id <> (p ->> 'employee_id')::uuid) then
      raise exception 'Face not recognised. Try again or use your PIN.';
    end if;
    select * into v_emp from public.employees where id = v_m.employee_id;
  else
    v_emp := public.check_pin(v_store, p ->> 'pin');
    if v_emp.id is null then
      return jsonb_build_object('ok', false, 'error', 'Wrong PIN');
    end if;
  end if;
  if coalesce((v_settings ->> 'require_photo')::boolean, true) and v_photo is null then
    raise exception 'A photo is required to clock in or out';
  end if;
  if v_photo is not null and split_part(v_photo, '/', 1) <> v_store::text then
    raise exception 'Invalid photo';
  end if;
  select max(coalesce(clock_out, clock_in)) into v_last from public.attendance where employee_id = v_emp.id;
  if v_last > now() - interval '60 seconds' then
    raise exception '%, you just punched less than a minute ago.', v_emp.name;
  end if;

  select * into v_open from public.attendance where employee_id = v_emp.id and clock_out is null order by clock_in desc limit 1 for update;
  if v_open.id is not null and v_open.clock_in > now() - interval '18 hours' then
    update public.attendance set clock_out = now(), out_photo = v_photo, out_method = v_method where id = v_open.id returning * into v_rec;
    v_action := 'out';
  else
    if v_open.id is not null then
      update public.attendance set notes = trim(coalesce(notes, '') || ' [Missing clock-out]') where id = v_open.id;
    end if;
    insert into public.attendance (store_id, employee_id, clock_in, in_photo, in_method)
    values (v_store, v_emp.id, now(), v_photo, v_method) returning * into v_rec;
    v_action := 'in';
  end if;
  return jsonb_build_object('ok', true, 'action', v_action, 'time', now(), 'employee', public.kiosk_employee(v_emp.id), 'record', to_jsonb(v_rec));
end;
$$;

-- ---------------------------------------------------------------------------
-- Attendance management
-- ---------------------------------------------------------------------------
create or replace function public.list_attendance(p_from timestamptz default null, p_to timestamptz default null,
                                                  p_employee uuid default null, p_mine boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(case when p_mine then 0 else 2 end);
  v_me uuid := public.app_employee();
begin
  return coalesce((
    select jsonb_agg(r order by r.clock_in desc) from (
      select a.*, e.name as employee_name, ed.name as edited_by_name,
             e.schedule_start, e.schedule_end, e.work_days, e.hired_at
        from public.attendance a
        join public.employees e on e.id = a.employee_id
        left join public.employees ed on ed.id = a.edited_by
       where a.store_id = v_store
         and (not p_mine or a.employee_id = v_me)
         and (p_employee is null or a.employee_id = p_employee)
         and (p_from is null or a.clock_in >= p_from)
         and (p_to is null or a.clock_in < p_to)
       order by a.clock_in desc
       limit case when p_mine then 60 else 1000 end) r), '[]'::jsonb);
end;
$$;

create or replace function public.save_attendance(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_in timestamptz := nullif(p ->> 'clock_in', '')::timestamptz;
  v_out timestamptz := nullif(p ->> 'clock_out', '')::timestamptz;
begin
  if v_in is null then raise exception 'Invalid clock-in time'; end if;
  if v_out is not null and v_out <= v_in then raise exception 'Clock-out must be after clock-in'; end if;
  if v_id is null then
    if not exists (select 1 from public.employees where id = (p ->> 'employee_id')::uuid and store_id = v_store) then
      raise exception 'Employee not found';
    end if;
    insert into public.attendance (store_id, employee_id, clock_in, clock_out, in_method, out_method, notes, edited_by)
    values (v_store, (p ->> 'employee_id')::uuid, v_in, v_out, 'manual', case when v_out is not null then 'manual' end,
            nullif(p ->> 'notes', ''), public.app_employee());
  else
    update public.attendance set clock_in = v_in, clock_out = v_out,
      out_method = coalesce(out_method, case when v_out is not null then 'manual' end),
      notes = case when p ? 'notes' then nullif(p ->> 'notes', '') else notes end,
      edited_by = public.app_employee()
     where id = v_id and store_id = v_store;
    if not found then raise exception 'Record not found'; end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sales report. p_tz = minutes from JavaScript's Date#getTimezoneOffset().
-- ---------------------------------------------------------------------------
create or replace function public.report_sales(p_store uuid, p_from timestamptz, p_to timestamptz)
returns setof public.sales language sql stable security definer set search_path = public as $$
  select * from public.sales where store_id = p_store and created_at >= p_from and created_at < p_to;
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
    'by_payment', coalesce((select jsonb_agg(x order by x.amount desc) from (
        select payment_type as name, count(*) as count, round(sum(total), 2) as amount from public.report_sales(v_store, p_from, p_to) group by 1) x), '[]'::jsonb),
    'low_stock', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'stock', stock, 'low_stock', low_stock) order by stock)
        from public.items where store_id = v_store and track_stock and active and stock <= low_stock), '[]'::jsonb));
end;
$$;
