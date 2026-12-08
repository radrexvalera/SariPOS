-- 0014_offline_punch.sql
-- Offline time clock. Without signal the time clock saves the punch on the
-- device (time, photo, and the face data or PIN) and uploads it later through
-- sync_punch. The server matches the face or PIN then, the same way as an
-- online punch, and clocks the person in or out at the time of the punch.
--  * Idempotent on the punch id: a retry never doubles a punch.
--  * A punch that cannot be placed (face not recognised, wrong PIN, clashes
--    with other punches, too old) is not lost: it is kept for a manager to
--    check under Attendance, with its photo and time.

create table public.punch_uploads (
  id          uuid primary key,                 -- made on the device
  store_id    uuid not null references public.stores (id) on delete cascade,
  employee_id uuid references public.employees (id) on delete set null,
  punched_at  timestamptz not null,
  method      text not null,
  photo       text,
  status      text not null,                    -- 'done' | 'review' | 'dismissed'
  reason      text,
  result      jsonb,
  created_at  timestamptz not null default now()
);
create index punch_uploads_review on public.punch_uploads (store_id, punched_at) where status = 'review';
alter table public.punch_uploads enable row level security;   -- read and written only through the functions below
revoke all on public.punch_uploads from anon, authenticated;

create or replace function public.sync_punch(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(-1);
  v_settings jsonb := public.settings_of(v_store);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_at timestamptz := public.device_time(p ->> 'at');
  v_method text := case when p ->> 'method' = 'face' then 'face' else 'pin' end;
  v_photo text := nullif(p ->> 'photo', '');
  v_prev public.punch_uploads;
  v_emp public.employees;
  v_m record;
  v_open public.attendance;
  v_rec public.attendance;
  v_action text;
  v_reason text;
  v_result jsonb;
begin
  if v_id is null then raise exception 'Punch id is missing'; end if;
  if not public.store_has_hris(v_store) then
    raise exception 'Time clock, attendance and payroll are not in this store''s plan.' using errcode = '42501';
  end if;
  select * into v_prev from public.punch_uploads where id = v_id;
  if v_prev.id is not null then
    if v_prev.store_id <> v_store then raise exception 'Invalid punch'; end if;
    return coalesce(v_prev.result, jsonb_build_object('ok', false, 'status', v_prev.status, 'error', v_prev.reason));
  end if;
  if v_photo is not null and split_part(v_photo, '/', 1) <> v_store::text then
    raise exception 'Invalid photo';
  end if;

  -- Who is it?
  if v_method = 'face' then
    begin
      select * into v_m from public.face_match(v_store, public.to_descriptor(p -> 'descriptor'));
    exception when others then v_m := null;
    end;
    if v_m.employee_id is null or v_m.distance > coalesce((v_settings ->> 'face_threshold')::numeric, 0.5) then
      v_reason := 'Face not recognised';
    else
      select * into v_emp from public.employees where id = v_m.employee_id;
    end if;
  else
    v_emp := public.check_pin(v_store, p ->> 'pin');   -- raises while PINs are locked: the upload is tried again later
    if v_emp.id is null then v_reason := 'Wrong PIN'; end if;
  end if;

  if v_reason is null and v_at < now() - interval '14 days' then
    v_reason := 'Punch is more than 14 days old';
  end if;
  if v_reason is null and exists (
      select 1 from public.attendance where employee_id = v_emp.id
         and (abs(extract(epoch from clock_in - v_at)) < 60 or abs(extract(epoch from coalesce(clock_out, clock_in) - v_at)) < 60)) then
    -- Same punch already recorded (e.g. tapped twice): nothing to do.
    v_result := jsonb_build_object('ok', true, 'action', 'duplicate', 'time', v_at, 'employee', public.kiosk_employee(v_emp.id));
    insert into public.punch_uploads (id, store_id, employee_id, punched_at, method, photo, status, result)
    values (v_id, v_store, v_emp.id, v_at, v_method, v_photo, 'done', v_result);
    return v_result;
  end if;

  if v_reason is null then
    -- Punches made after this one are already recorded: placing it would be a guess.
    if exists (select 1 from public.attendance where employee_id = v_emp.id
                  and (clock_in > v_at and clock_in < v_at + interval '18 hours'
                       or clock_in <= v_at and clock_out > v_at)) then
      v_reason := 'Clashes with other punches';
    end if;
  end if;

  if v_reason is not null then
    insert into public.punch_uploads (id, store_id, employee_id, punched_at, method, photo, status, reason)
    values (v_id, v_store, v_emp.id, v_at, v_method, v_photo, 'review', v_reason);
    return jsonb_build_object('ok', false, 'status', 'review', 'error', v_reason);
  end if;

  select * into v_open from public.attendance
   where employee_id = v_emp.id and clock_out is null and clock_in <= v_at
   order by clock_in desc limit 1 for update;
  if v_open.id is not null and v_open.clock_in > v_at - interval '18 hours' then
    update public.attendance set clock_out = v_at, out_photo = v_photo, out_method = v_method,
           notes = case when notes like '%[Offline]%' then notes else trim(coalesce(notes, '') || ' [Offline]') end
     where id = v_open.id returning * into v_rec;
    v_action := 'out';
  else
    if v_open.id is not null then
      update public.attendance set notes = trim(coalesce(notes, '') || ' [Missing clock-out]') where id = v_open.id;
    end if;
    insert into public.attendance (store_id, employee_id, clock_in, in_photo, in_method, notes)
    values (v_store, v_emp.id, v_at, v_photo, v_method, '[Offline]') returning * into v_rec;
    v_action := 'in';
  end if;
  v_result := jsonb_build_object('ok', true, 'action', v_action, 'time', v_at, 'employee', public.kiosk_employee(v_emp.id), 'record', to_jsonb(v_rec));
  insert into public.punch_uploads (id, store_id, employee_id, punched_at, method, photo, status, result)
  values (v_id, v_store, v_emp.id, v_at, v_method, v_photo, 'done', v_result);
  return v_result;
end;
$$;

-- Offline punches a manager has to check.
create or replace function public.punch_reviews()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
begin
  if not public.store_has_hris(v_store) then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', u.id, 'punched_at', u.punched_at, 'method', u.method, 'photo', u.photo,
             'reason', u.reason, 'employee_id', u.employee_id, 'employee_name', e.name) order by u.punched_at)
      from public.punch_uploads u left join public.employees e on e.id = u.employee_id
     where u.store_id = v_store and u.status = 'review'), '[]'::jsonb);
end;
$$;

create or replace function public.dismiss_punch_review(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_level(2);
begin
  update public.punch_uploads set status = 'dismissed' where id = p_id and store_id = v_store and status = 'review';
  if not found then raise exception 'Punch not found'; end if;
end;
$$;

revoke execute on function public.sync_punch(jsonb), public.punch_reviews(), public.dismiss_punch_review(uuid) from public, anon;
grant execute on function public.sync_punch(jsonb), public.punch_reviews(), public.dismiss_punch_review(uuid) to authenticated;
