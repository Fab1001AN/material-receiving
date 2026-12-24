-- Purchased Material Receiving & Inventory: PostgreSQL schema.
-- Quantities are kept separate on purpose:
--   ordered / received / awaiting replacement  -> po_lines
--   in the building, by place and condition    -> stock
--   issued / returned to supplier / adjusted   -> batches
-- movements is the append-only ledger that explains every change.

create table users (
  id bigint generated always as identity primary key,
  username text not null,
  name text not null,
  role text not null check (role in ('admin','team','viewer')),
  permissions jsonb not null default '{}',        -- per-person overrides of the role defaults
  pin_hash text,
  password_hash text,
  active boolean not null default true,
  failed_attempts int not null default 0,
  locked_until timestamptz,
  external_id text unique,                        -- the same person in another application
  created_at timestamptz not null default now()
);
create unique index users_username on users (lower(username));

create table stations (
  id bigint generated always as identity primary key,
  name text not null,
  token_hash text not null unique,
  active boolean not null default true,
  created_by bigint references users,
  created_at timestamptz not null default now()
);

create table sessions (
  token_hash text primary key,
  user_id bigint not null references users,
  station_id bigint references stations,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  expires_at timestamptz not null
);

create table api_keys (
  id bigint generated always as identity primary key,
  name text not null,
  key_hash text not null unique,
  prefix text not null,
  can_write boolean not null default false,
  active boolean not null default true,
  last_used_at timestamptz,
  created_by bigint references users,
  created_at timestamptz not null default now()
);

create table settings (key text primary key, value jsonb not null);

-- One row per completed action. Makes repeated clicks and network retries harmless.
create table requests (
  key uuid primary key,
  user_id bigint references users,
  kind text not null,
  body_hash text not null,
  result jsonb,
  created_at timestamptz not null default now()
);

create table suppliers (
  id bigint generated always as identity primary key,
  name text not null,
  external_id text unique
);
create unique index suppliers_name on suppliers (lower(name));

-- Projects and units are references, not a project master. external_* holds the planning system's own IDs.
create table projects (
  id uuid primary key default gen_random_uuid(),
  job_number text not null check (job_number like 'TM _%'),   -- the app adds TM, so 1020 and TM 1020 cannot become two projects
  name text,
  external_system text,
  external_id text,
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (external_system, external_id)
);
create unique index projects_job on projects (lower(job_number));

create table units (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects,
  unit_number text not null,
  external_system text,
  external_id text,
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (external_system, external_id),
  unique (id, project_id)
);
create unique index units_number on units (project_id, lower(unit_number));

create table categories (
  id bigint generated always as identity primary key,
  parent_id bigint references categories,
  name text not null,
  icon text not null default 'box',
  sort int not null default 0,
  active boolean not null default true,
  sheet_mode text not null default 'each' check (sheet_mode in ('each','lot')),
  spec_fields text[] not null default '{}',
  show_cards boolean not null default false  -- open as subcategory cards (Coils) instead of one list
);
create unique index categories_name on categories (coalesce(parent_id,0), lower(name));

create table uoms (
  code text primary key,
  name text not null,
  decimals boolean not null default false,
  sort int not null default 0
);

create table locations (
  id bigint generated always as identity primary key,
  code text not null,
  name text not null,
  description text,
  notes text,
  status text not null default 'available' check (status in ('available','full','restricted','inactive')),
  sort int not null default 0
);
create unique index locations_code on locations (lower(code));
create unique index locations_name on locations (lower(name));

create table location_categories (
  location_id bigint not null references locations on delete cascade,
  category_id bigint not null references categories on delete cascade,
  preferred boolean not null default false,
  primary key (location_id, category_id)
);

create table purchase_orders (
  id bigint generated always as identity primary key,
  po_number text not null,
  supplier_id bigint not null references suppliers,
  order_date date,
  expected_date date,
  state text not null default 'open' check (state in ('open','held','cancelled')),
  notes text,
  external_id text unique,
  version int not null default 1,
  created_by bigint references users,
  created_at timestamptz not null default now()
);
create unique index po_number on purchase_orders (lower(po_number));

create table po_lines (
  id bigint generated always as identity primary key,
  po_id bigint not null references purchase_orders,
  line_no int not null,
  category_id bigint not null references categories,
  description text not null,
  manufacturer text,
  model text,
  specs jsonb not null default '{}',
  uom text not null default 'pcs' references uoms,
  project_id uuid references projects,
  unit_id uuid,
  notes text,
  cancelled boolean not null default false,
  ordered_qty numeric(12,3) not null check (ordered_qty > 0),
  received_qty numeric(12,3) not null default 0 check (received_qty >= 0),        -- net of receiving corrections
  replacement_qty numeric(12,3) not null default 0 check (replacement_qty >= 0),  -- sent back, supplier owes a new one
  unique (po_id, line_no),
  foreign key (unit_id, project_id) references units (id, project_id),
  constraint no_over_receiving check (received_qty <= ordered_qty + replacement_qty)
);
create index on po_lines (project_id);
create index on po_lines (unit_id);

create table receipts (
  id bigint generated always as identity primary key,
  po_id bigint not null references purchase_orders,
  received_by bigint not null references users,
  received_at timestamptz not null default now(),
  packing_slip text,
  notes text
);
create index on receipts (po_id);

create table receipt_lines (
  id bigint generated always as identity primary key,
  receipt_id bigint not null references receipts,
  po_line_id bigint not null references po_lines,
  qty numeric(12,3) not null check (qty > 0),
  corrected_qty numeric(12,3) not null default 0,
  sheet_mode text not null default 'each',
  check (corrected_qty between 0 and qty)
);
create index on receipt_lines (receipt_id);
create index on receipt_lines (po_line_id);

-- A batch is the unique tracked record: one receipt line in one location, or one opening-inventory entry.
create table batches (
  id bigint generated always as identity primary key,
  source text not null check (source in ('receipt','opening')),
  receipt_line_id bigint references receipt_lines,
  po_line_id bigint references po_lines,
  category_id bigint not null references categories,
  description text not null,
  manufacturer text,
  model text,
  specs jsonb not null default '{}',
  uom text not null references uoms,
  project_id uuid references projects,
  unit_id uuid,
  supplier_id bigint references suppliers,
  received_at timestamptz,                 -- null = unknown (opening inventory)
  received_by bigint references users,     -- null = unknown (opening inventory)
  notes text,
  received_qty numeric(12,3) not null check (received_qty > 0),
  adjusted_qty numeric(12,3) not null default 0,
  issued_qty numeric(12,3) not null default 0 check (issued_qty >= 0),
  supplier_returned_qty numeric(12,3) not null default 0 check (supplier_returned_qty >= 0),
  created_by bigint references users,
  created_at timestamptz not null default now(),
  foreign key (unit_id, project_id) references units (id, project_id),
  check ((source = 'receipt') = (receipt_line_id is not null))
);
create index on batches (receipt_line_id);
create index on batches (po_line_id);
create index on batches (project_id);
create index on batches (unit_id);

create table stock (
  batch_id bigint not null references batches,
  location_id bigint not null references locations,
  condition text not null check (condition in ('available','hold','damaged','incorrect','rejected')),
  qty numeric(12,3) not null check (qty >= 0),       -- the database itself refuses negative inventory
  primary key (batch_id, location_id, condition)
);
create index stock_present on stock (location_id) where qty > 0;

create table movements (
  id bigint generated always as identity primary key,
  batch_id bigint not null references batches,
  type text not null check (type in ('receive','opening','move','issue','return','problem','release','supplier_return','receipt_correction','count_correction')),
  qty numeric(12,3) not null check (qty > 0),
  from_location bigint references locations, from_condition text,
  to_location bigint references locations, to_condition text,
  reason text,
  user_id bigint not null references users,
  at timestamptz not null default now()
);
create index on movements (batch_id);

create table photos (
  id uuid primary key default gen_random_uuid(),
  mime text not null,
  bytes int not null,
  caption text,
  receipt_id bigint references receipts,
  receipt_line_id bigint references receipt_lines,
  batch_id bigint references batches,
  uploaded_by bigint references users,
  uploaded_at timestamptz not null default now(),
  removed_at timestamptz
);
create index on photos (receipt_id);
create index on photos (receipt_line_id);
create index on photos (batch_id);
-- Used only when PHOTO_STORAGE=database.
create table photo_data (key text primary key, data bytea not null);

create table print_requests (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('receipt','reprint')),
  sheets jsonb not null,                    -- exactly what was asked for, so a print service could pick it up later
  sheet_count int not null,
  status text not null default 'requested', -- never "printed": a browser cannot confirm that paper came out
  user_id bigint not null references users,
  at timestamptz not null default now()
);

create table opening_imports (
  id bigint generated always as identity primary key,
  content_hash text not null unique,
  rows int not null,
  user_id bigint references users,
  at timestamptz not null default now()
);

create table activity (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id bigint references users,
  user_name text not null,
  action text not null,
  component text, job text, unit text, po_number text,
  qty numeric(12,3), uom text,
  before jsonb, after jsonb, detail text,
  batch_id bigint references batches,
  po_id bigint references purchase_orders
);
create index on activity (at desc);

create function refuse_change() returns trigger language plpgsql as $$
begin raise exception '% records cannot be changed or deleted. Use a correction.', tg_table_name; end $$;
create trigger keep_movements before update or delete on movements for each row execute function refuse_change();
create trigger keep_activity before update or delete on activity for each row execute function refuse_change();
create trigger keep_receipts before update or delete on receipts for each row execute function refuse_change();
create trigger keep_receipt_lines before delete on receipt_lines for each row execute function refuse_change();
create trigger keep_batches before delete on batches for each row execute function refuse_change();

create view v_po_line as
select l.*, case when l.cancelled or o.state = 'cancelled' then 0 else l.ordered_qty + l.replacement_qty - l.received_qty end as outstanding_qty,
  c.name as category, coalesce(p.name, c.name) as main_category, coalesce(p.id, c.id) as main_category_id,
  coalesce(nullif(c.sheet_mode,'each'), p.sheet_mode, c.sheet_mode) as sheet_mode,
  j.job_number, j.name as project_name, u.unit_number, m.decimals
from po_lines l join purchase_orders o on o.id = l.po_id join categories c on c.id = l.category_id left join categories p on p.id = c.parent_id
  join uoms m on m.code = l.uom left join projects j on j.id = l.project_id left join units u on u.id = l.unit_id;

create view v_po as
select o.*, s.name as supplier, t.lines, t.ordered_qty, t.received_qty, t.outstanding_qty, t.jobs,
  case when o.state = 'cancelled' then 'Cancelled' when o.state = 'held' then 'On Hold'
       when coalesce(t.received_qty,0) = 0 then 'Not Received'
       when t.outstanding_qty > 0 then 'Partially Received' else 'Fully Received' end as status
from purchase_orders o join suppliers s on s.id = o.supplier_id
left join lateral (select count(*)::int as lines, sum(l.ordered_qty) as ordered_qty, sum(l.received_qty) as received_qty,
    sum(l.outstanding_qty) as outstanding_qty, array_agg(distinct l.job_number) filter (where l.job_number is not null) as jobs
  from v_po_line l where l.po_id = o.id) t on true;

create view v_batch as
select b.id as batch_id, b.source, b.description, b.manufacturer, b.model, b.specs, b.uom, b.notes,
  b.received_at, b.received_qty, b.adjusted_qty, b.issued_qty, b.supplier_returned_qty, b.receipt_line_id, b.po_line_id,
  c.id as category_id, c.name as category, coalesce(p.id, c.id) as main_category_id, coalesce(p.name, c.name) as main_category,
  j.id as project_id, j.job_number, j.name as project_name, u.id as unit_id, u.unit_number,
  o.id as po_id, o.po_number, s.name as supplier, e.name as received_by, r.id as receipt_id, r.packing_slip,
  rl.sheet_mode, m.decimals,
  (select array_agg(f.id order by f.uploaded_at) from photos f where f.removed_at is null
     and (f.batch_id = b.id or f.receipt_line_id = b.receipt_line_id)) as photo_ids
from batches b join categories c on c.id = b.category_id left join categories p on p.id = c.parent_id
  join uoms m on m.code = b.uom
  left join projects j on j.id = b.project_id left join units u on u.id = b.unit_id
  left join po_lines l on l.id = b.po_line_id left join purchase_orders o on o.id = l.po_id
  left join suppliers s on s.id = coalesce(o.supplier_id, b.supplier_id) left join users e on e.id = b.received_by
  left join receipt_lines rl on rl.id = b.receipt_line_id left join receipts r on r.id = rl.receipt_id;

-- Must always return no rows. Checked by the tests, and shown to administrators in Settings.
create view v_balance_errors as
select b.id as batch_id, b.received_qty + b.adjusted_qty as expected,
  coalesce((select sum(qty) from stock where batch_id = b.id),0) + b.issued_qty + b.supplier_returned_qty as actual
from batches b
where b.received_qty + b.adjusted_qty <> coalesce((select sum(qty) from stock where batch_id = b.id),0) + b.issued_qty + b.supplier_returned_qty;
