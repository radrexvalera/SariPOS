-- 0006_security.sql
-- Row Level Security on every table. A caller only ever sees rows of the
-- store it works in (public.app_store()), at its role level (public.app_level()):
--   -1 enrolled device without PIN, 0 staff, 1 cashier, 2 manager, 3 owner (email login).
-- Sales, shifts, stock, attendance and employees are written only through the
-- SECURITY DEFINER functions in 0003-0005.

do $$
declare
  t text;
begin
  foreach t in array array[
    'stores', 'store_private', 'store_settings', 'platform_admins', 'employees', 'employee_secrets', 'face_samples',
    'devices', 'pin_attempts', 'categories', 'items', 'item_variants', 'modifier_groups', 'modifier_options',
    'item_modifier_groups', 'discounts', 'deals', 'customers', 'shifts', 'cash_movements', 'sales', 'sale_items',
    'open_tickets', 'stock_adjustments', 'attendance', 'payroll_runs', 'payroll_items'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Table privileges (defence in depth on top of RLS)
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;

grant select on public.stores, public.platform_admins, public.employees, public.shifts, public.cash_movements,
  public.sales, public.sale_items, public.stock_adjustments to authenticated;
grant select, update on public.store_settings to authenticated;
grant select, delete on public.devices, public.attendance to authenticated;
grant select, insert, update, delete on public.categories, public.item_variants, public.modifier_groups,
  public.modifier_options, public.item_modifier_groups, public.discounts, public.deals, public.customers,
  public.open_tickets, public.payroll_runs, public.payroll_items to authenticated;
-- Items: stock only changes through sales, refunds and adjust_stock (which keeps a log).
grant select, insert, delete on public.items to authenticated;
grant update (name, category_id, price, cost, sku, barcode, color, image, track_stock, low_stock, active) on public.items to authenticated;
-- store_private, employee_secrets, face_samples, pin_attempts: no access at all.

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------
-- Generic store policies: (table, min level to read, min level to write)
do $$
declare
  r record;
begin
  for r in select * from (values
      ('categories', 1, 2), ('items', 1, 2), ('item_variants', 1, 2), ('modifier_groups', 1, 2),
      ('modifier_options', 1, 2), ('item_modifier_groups', 1, 2), ('discounts', 1, 2), ('deals', 1, 2),
      ('customers', 1, 1), ('open_tickets', 1, 1),
      ('payroll_runs', 3, 3), ('payroll_items', 3, 3),
      ('shifts', 1, 99), ('cash_movements', 1, 99), ('sales', 1, 99), ('sale_items', 1, 99),
      ('stock_adjustments', 2, 99)
    ) as t(tbl, read_level, write_level) loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (store_id = (select public.app_store()) and (select public.app_level()) >= %s)',
      r.tbl || '_select', r.tbl, r.read_level);
    if r.write_level < 99 then
      execute format(
        'create policy %I on public.%I for insert to authenticated with check (store_id = (select public.app_store()) and (select public.app_level()) >= %s)',
        r.tbl || '_insert', r.tbl, r.write_level);
      execute format(
        'create policy %1$I on public.%2$I for update to authenticated using (store_id = (select public.app_store()) and (select public.app_level()) >= %3$s) with check (store_id = (select public.app_store()) and (select public.app_level()) >= %3$s)',
        r.tbl || '_update', r.tbl, r.write_level);
      execute format(
        'create policy %I on public.%I for delete to authenticated using (store_id = (select public.app_store()) and (select public.app_level()) >= %s)',
        r.tbl || '_delete', r.tbl,
        case when r.tbl = 'customers' then 2 else r.write_level end);
    end if;
  end loop;
end;
$$;

-- Stores: your own store; the landlord sees all (writes go through landlord_* RPCs).
create policy stores_select on public.stores for select to authenticated
  using (id = (select public.app_store()) or (select public.is_platform_admin()));

-- Settings: readable by everyone in the store (the kiosk needs them); owner edits.
create policy store_settings_select on public.store_settings for select to authenticated
  using (store_id = (select public.app_store()) or (select public.is_platform_admin()));
create policy store_settings_update on public.store_settings for update to authenticated
  using (store_id = (select public.app_store()) and (select public.app_level()) >= 3)
  with check (store_id = (select public.app_store()) and (select public.app_level()) >= 3);

create policy platform_admins_select on public.platform_admins for select to authenticated
  using (user_id = auth.uid());

-- Employees: managers see the team; everyone sees their own record.
create policy employees_select on public.employees for select to authenticated
  using (store_id = (select public.app_store())
         and ((select public.app_level()) >= 2 or id = (select public.app_employee())));

-- Devices: the owner manages the store's devices; a device sees itself.
create policy devices_select on public.devices for select to authenticated
  using (user_id = auth.uid()
         or (store_id = (select public.app_store()) and (select public.app_level()) >= 3));
create policy devices_delete on public.devices for delete to authenticated
  using (store_id = (select public.app_store()) and (select public.app_level()) >= 3);

-- Attendance: managers see and delete; everyone sees their own.
create policy attendance_select on public.attendance for select to authenticated
  using (store_id = (select public.app_store())
         and ((select public.app_level()) >= 2
              or (employee_id = (select public.app_employee()) and (select public.app_level()) >= 0)));
create policy attendance_delete on public.attendance for delete to authenticated
  using (store_id = (select public.app_store()) and (select public.app_level()) >= 2);

-- ---------------------------------------------------------------------------
-- Function privileges: only the RPC API is callable by signed-in users.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

-- Used by RLS policies and column defaults.
grant execute on function public.app_store(), public.app_level(), public.app_employee(), public.is_platform_admin()
  to authenticated;

grant execute on function
  public.whoami(), public.enroll_device(text, text), public.unenroll_device(), public.pin_login(text), public.pin_logout(),
  public.claim_invites(),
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
  public.landlord_stores(timestamptz, timestamptz), public.landlord_create_store(jsonb),
  public.landlord_update_store(uuid, jsonb), public.landlord_set_owner_pin(uuid, text),
  public.store_join_code(uuid), public.rotate_join_code(uuid)
  to authenticated;
