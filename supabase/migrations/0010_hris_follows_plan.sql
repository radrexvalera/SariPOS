-- 0010_hris_follows_plan.sql
-- HRIS follows the store's plan only. "Never bill this store" means it is not
-- charged; it no longer unlocks HRIS on a plan without it. (A store with no
-- plan at all keeps everything.)

create or replace function public.store_has_hris(p_store uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(p.hris, true)
                     from public.stores s left join public.plans p on p.id = s.plan_id
                    where s.id = p_store), false);
$$;
