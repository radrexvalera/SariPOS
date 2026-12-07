-- 0002_tables.sql
-- Business data. Every row carries store_id, which defaults to the caller's
-- store, and RLS (0005) keeps every query inside that store.
-- Money is numeric(12,2) (exact decimal pesos); quantities numeric(12,3).

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table public.categories (
  id       uuid primary key default gen_random_uuid(),
  store_id uuid not null default public.app_store() references public.stores (id) on delete cascade,
  name     text not null check (length(trim(name)) > 0),
  color    text not null default '#64748b',
  sort     integer not null default 0
);
create index categories_store on public.categories (store_id);

create table public.items (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null default public.app_store() references public.stores (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  category_id uuid references public.categories (id) on delete set null,
  price       numeric(12,2) not null default 0,
  cost        numeric(12,2) not null default 0,
  sku         text,
  barcode     text,
  color       text not null default '#64748b',
  image       text,
  track_stock boolean not null default false,
  stock       numeric(12,3) not null default 0,
  low_stock   numeric(12,3) not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index items_store on public.items (store_id);

create table public.item_variants (
  id       uuid primary key default gen_random_uuid(),
  store_id uuid not null default public.app_store() references public.stores (id) on delete cascade,
  item_id  uuid not null references public.items (id) on delete cascade,
  name     text not null,
  price    numeric(12,2) not null default 0,
  cost     numeric(12,2) not null default 0,
  sku      text,
  sort     integer not null default 0
);
create index item_variants_item on public.item_variants (item_id);

create table public.modifier_groups (
  id       uuid primary key default gen_random_uuid(),
  store_id uuid not null default public.app_store() references public.stores (id) on delete cascade,
  name     text not null check (length(trim(name)) > 0),
  required boolean not null default false,
  multiple boolean not null default true
);
create index modifier_groups_store on public.modifier_groups (store_id);

create table public.modifier_options (
  id       uuid primary key default gen_random_uuid(),
  store_id uuid not null default public.app_store() references public.stores (id) on delete cascade,
  group_id uuid not null references public.modifier_groups (id) on delete cascade,
  name     text not null,
  price    numeric(12,2) not null default 0,
  sort     integer not null default 0
);
create index modifier_options_group on public.modifier_options (group_id);

create table public.item_modifier_groups (
  store_id uuid not null default public.app_store() references public.stores (id) on delete cascade,
  item_id  uuid not null references public.items (id) on delete cascade,
  group_id uuid not null references public.modifier_groups (id) on delete cascade,
  primary key (item_id, group_id)
);

create table public.discounts (
  id       uuid primary key default gen_random_uuid(),
  store_id uuid not null default public.app_store() references public.stores (id) on delete cascade,
  name     text not null check (length(trim(name)) > 0),
  type     text not null check (type in ('percent', 'amount')),
  value    numeric(12,2) not null check (value >= 0),
  active   boolean not null default true
);
create index discounts_store on public.discounts (store_id);

-- Mix-and-match bundles: any `qty` of the listed items/categories for `price`.
create table public.deals (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null default public.app_store() references public.stores (id) on delete cascade,
  name         text not null check (length(trim(name)) > 0),
  qty          integer not null check (qty >= 2),
  price        numeric(12,2) not null check (price >= 0),
  item_ids     uuid[] not null default '{}',
  category_ids uuid[] not null default '{}',
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  check (cardinality(item_ids) + cardinality(category_ids) > 0)
);
create index deals_store on public.deals (store_id);

create table public.customers (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null default public.app_store() references public.stores (id) on delete cascade,
  name       text not null check (length(trim(name)) > 0),
  phone      text,
  email      text,
  points     numeric(12,2) not null default 0,
  notes      text,
  created_at timestamptz not null default now()
);
create index customers_store on public.customers (store_id);

-- ---------------------------------------------------------------------------
-- Shifts, sales, tickets, stock
-- ---------------------------------------------------------------------------
create table public.shifts (
  id            uuid primary key default gen_random_uuid(),
  store_id      uuid not null references public.stores (id) on delete cascade,
  opened_by     uuid references public.employees (id) on delete set null,
  closed_by     uuid references public.employees (id) on delete set null,
  opened_at     timestamptz not null default now(),
  closed_at     timestamptz,
  opening_cash  numeric(12,2) not null default 0,
  expected_cash numeric(12,2),
  actual_cash   numeric(12,2),
  notes         text
);
create index shifts_store on public.shifts (store_id, opened_at desc);
-- At most one open shift per store.
create unique index shifts_one_open on public.shifts (store_id) where closed_at is null;

create table public.cash_movements (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.stores (id) on delete cascade,
  shift_id    uuid not null references public.shifts (id) on delete cascade,
  type        text not null check (type in ('in', 'out')),
  amount      numeric(12,2) not null check (amount > 0),
  note        text,
  employee_id uuid references public.employees (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index cash_movements_shift on public.cash_movements (shift_id);

create table public.sales (
  id             uuid primary key default gen_random_uuid(),  -- may be generated on the device (idempotent retries)
  store_id       uuid not null references public.stores (id) on delete cascade,
  receipt_no     text not null,
  kind           text not null default 'sale' check (kind in ('sale', 'refund')),
  refund_of      uuid references public.sales (id) on delete set null,
  shift_id       uuid references public.shifts (id) on delete set null,
  employee_id    uuid references public.employees (id) on delete set null,
  customer_id    uuid references public.customers (id) on delete set null,
  order_type     text,
  subtotal       numeric(12,2) not null,
  discount_total numeric(12,2) not null default 0,
  discounts      jsonb not null default '[]'::jsonb,
  tax_total      numeric(12,2) not null default 0,
  total          numeric(12,2) not null,
  cost_total     numeric(12,2) not null default 0,
  payment_type   text not null,
  amount_paid    numeric(12,2) not null default 0,
  change_due     numeric(12,2) not null default 0,
  points_earned  numeric(12,2) not null default 0,
  note           text,
  created_at     timestamptz not null default now(),
  unique (store_id, receipt_no)
);
create index sales_store_created on public.sales (store_id, created_at);
create index sales_shift on public.sales (shift_id);
create index sales_refund_of on public.sales (refund_of);

create table public.sale_items (
  id               uuid primary key default gen_random_uuid(),
  store_id         uuid not null references public.stores (id) on delete cascade,
  sale_id          uuid not null references public.sales (id) on delete cascade,
  line_no          integer not null default 0,
  item_id          uuid references public.items (id) on delete set null,
  variant_id       uuid,
  category_id      uuid,
  name             text not null,
  variant_name     text,
  modifiers        jsonb not null default '[]'::jsonb,
  note             text,
  qty              numeric(12,3) not null,
  unit_price       numeric(12,2) not null,
  unit_cost        numeric(12,2) not null default 0,
  line_total       numeric(12,2) not null,
  refunded_qty     numeric(12,3) not null default 0,
  refund_source_id uuid
);
create index sale_items_sale on public.sale_items (sale_id);

create table public.open_tickets (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null default public.app_store() references public.stores (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  data        jsonb not null,
  employee_id uuid default public.app_employee() references public.employees (id) on delete set null,
  updated_at  timestamptz not null default now()
);
create index open_tickets_store on public.open_tickets (store_id);
create trigger open_tickets_set_updated_at before update on public.open_tickets
  for each row execute function public.set_updated_at();

create table public.stock_adjustments (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.stores (id) on delete cascade,
  item_id     uuid not null references public.items (id) on delete cascade,
  change      numeric(12,3) not null,
  reason      text not null,
  note        text,
  employee_id uuid references public.employees (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index stock_adjustments_store on public.stock_adjustments (store_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Attendance and payroll
-- ---------------------------------------------------------------------------
create table public.attendance (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.stores (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  clock_in    timestamptz not null,
  clock_out   timestamptz,
  in_photo    text,
  out_photo   text,
  in_method   text,
  out_method  text,
  notes       text,
  edited_by   uuid references public.employees (id) on delete set null,
  check (clock_out is null or clock_out > clock_in)
);
create index attendance_emp on public.attendance (employee_id, clock_in);
create index attendance_store on public.attendance (store_id, clock_in);

create table public.payroll_runs (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null default public.app_store() references public.stores (id) on delete cascade,
  period_start date not null,
  period_end   date not null check (period_end >= period_start),
  frequency    text not null,
  status       text not null default 'draft' check (status in ('draft', 'finalized')),
  notes        text,
  created_by   uuid default public.app_employee() references public.employees (id) on delete set null,
  created_at   timestamptz not null default now(),
  finalized_at timestamptz
);
create index payroll_runs_store on public.payroll_runs (store_id, period_start desc);

create table public.payroll_items (
  id               uuid primary key default gen_random_uuid(),
  store_id         uuid not null default public.app_store() references public.stores (id) on delete cascade,
  run_id           uuid not null references public.payroll_runs (id) on delete cascade,
  employee_id      uuid not null references public.employees (id) on delete cascade,
  data             jsonb not null,
  other_earnings   numeric(12,2) not null default 0,
  other_deductions numeric(12,2) not null default 0,
  adjustment_note  text,
  gross            numeric(12,2) not null default 0,
  total_deductions numeric(12,2) not null default 0,
  net              numeric(12,2) not null default 0
);
create index payroll_items_run on public.payroll_items (run_id);

-- Finalized payroll is read-only.
create or replace function public.payroll_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  v_status text;
begin
  if tg_table_name = 'payroll_runs' then
    if old.status = 'finalized' then
      raise exception 'Finalized payroll cannot be changed or deleted';
    end if;
  else
    select status into v_status from public.payroll_runs where id = coalesce(new.run_id, old.run_id);
    if v_status = 'finalized' then
      raise exception 'Finalized payroll cannot be changed';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger payroll_runs_guard before update or delete on public.payroll_runs
  for each row execute function public.payroll_guard();
create trigger payroll_items_guard before insert or update or delete on public.payroll_items
  for each row execute function public.payroll_guard();

-- ---------------------------------------------------------------------------
-- Cross-store guards for tables clients write directly: a row can only point
-- at a parent in the same store (e.g. an item cannot use another store's category).
-- ---------------------------------------------------------------------------
alter table public.categories      add constraint categories_store_id_key      unique (store_id, id);
alter table public.items           add constraint items_store_id_key           unique (store_id, id);
alter table public.modifier_groups add constraint modifier_groups_store_id_key unique (store_id, id);
alter table public.employees       add constraint employees_store_id_key       unique (store_id, id);
alter table public.payroll_runs    add constraint payroll_runs_store_id_key    unique (store_id, id);

alter table public.items add constraint items_category_same_store
  foreign key (store_id, category_id) references public.categories (store_id, id) on delete set null (category_id);
alter table public.item_variants add constraint item_variants_item_same_store
  foreign key (store_id, item_id) references public.items (store_id, id) on delete cascade;
alter table public.modifier_options add constraint modifier_options_group_same_store
  foreign key (store_id, group_id) references public.modifier_groups (store_id, id) on delete cascade;
alter table public.item_modifier_groups add constraint imq_item_same_store
  foreign key (store_id, item_id) references public.items (store_id, id) on delete cascade;
alter table public.item_modifier_groups add constraint imq_group_same_store
  foreign key (store_id, group_id) references public.modifier_groups (store_id, id) on delete cascade;
alter table public.open_tickets add constraint open_tickets_employee_same_store
  foreign key (store_id, employee_id) references public.employees (store_id, id) on delete set null (employee_id);
alter table public.payroll_items add constraint payroll_items_run_same_store
  foreign key (store_id, run_id) references public.payroll_runs (store_id, id) on delete cascade;
alter table public.payroll_items add constraint payroll_items_employee_same_store
  foreign key (store_id, employee_id) references public.employees (store_id, id) on delete cascade;
