-- Shift history: which phone (or email login) ran each shift, now that every
-- device has its own shift (0011). Shown in place of the shift id.
create or replace function public.shift_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public.shift_summary(s.id) || jsonb_build_object(
           'device_name', case when s.device_id is null then null
                               else coalesce(d.name, case when d.user_id is null then 'Email login' else 'Device' end) end)
         order by s.opened_at desc), '[]'::jsonb)
    from (select id, opened_at, device_id from public.shifts where store_id = public.require_level(2) order by opened_at desc limit 100) s
    left join public.devices d on d.user_id = s.device_id;
$$;
