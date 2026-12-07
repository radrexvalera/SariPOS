-- 0007_storage.sql
-- Private bucket for time-clock and face-enrollment photos: <store_id>/<file>.
-- Anyone working in a store (including a kiosk device) can upload to and read
-- its own store's folder only. Skipped where Supabase Storage is not installed
-- (the PGlite test harness).

do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('photos', 'photos', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;

  create policy "photos: upload to own store" on storage.objects for insert to authenticated
    with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select public.app_store())::text);
  create policy "photos: read own store" on storage.objects for select to authenticated
    using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select public.app_store())::text);
end;
$$;
