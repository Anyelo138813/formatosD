create table if not exists production_plan_sources (
  id uuid primary key default gen_random_uuid(),
  version integer not null unique check (version > 0),
  is_active boolean not null default false,
  status text not null default 'uploaded'
    check (status in ('uploaded','invalid','ready','applied','cancelled','failed')),
  storage_bucket text not null,
  storage_path text not null,
  original_name text not null,
  mime_type text,
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  sheet_name text,
  header_row integer,
  header_depth integer,
  source_data jsonb not null default '{}'::jsonb check (jsonb_typeof(source_data) = 'object'),
  imported_count integer not null default 0 check (imported_count >= 0),
  duplicate_count integer not null default 0 check (duplicate_count >= 0),
  rejected_count integer not null default 0 check (rejected_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists production_plan_sources_one_active_idx
  on production_plan_sources (is_active)
  where is_active;
create index if not exists production_plan_sources_created_idx
  on production_plan_sources (created_at desc);
create index if not exists production_plan_sources_sha_idx
  on production_plan_sources (sha256);

create table if not exists production_plan_imports (
  id uuid primary key default gen_random_uuid(),
  source_file_version_id uuid not null unique references production_plan_sources(id) on delete restrict,
  status text not null default 'uploaded'
    check (status in ('uploaded','invalid','ready','applying','applied','cancelled','failed')),
  source_row_count integer not null default 0 check (source_row_count >= 0),
  data_row_count integer not null default 0 check (data_row_count >= 0),
  auxiliary_row_count integer not null default 0 check (auxiliary_row_count >= 0),
  blank_row_count integer not null default 0 check (blank_row_count >= 0),
  new_count integer not null default 0 check (new_count >= 0),
  modified_count integer not null default 0 check (modified_count >= 0),
  unchanged_count integer not null default 0 check (unchanged_count >= 0),
  absent_count integer not null default 0 check (absent_count >= 0),
  rejected_count integer not null default 0 check (rejected_count >= 0),
  conflict_count integer not null default 0 check (conflict_count >= 0),
  blocking_conflict_count integer not null default 0 check (blocking_conflict_count >= 0),
  manual_adjustment_warning_count integer not null default 0 check (manual_adjustment_warning_count >= 0),
  parsed_data jsonb not null default '{}'::jsonb check (jsonb_typeof(parsed_data) = 'object'),
  conflicts jsonb not null default '[]'::jsonb check (jsonb_typeof(conflicts) = 'array'),
  validation_summary jsonb not null default '{}'::jsonb check (jsonb_typeof(validation_summary) = 'object'),
  applied_at timestamptz,
  cancelled_at timestamptz,
  failure_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists production_plan_imports_status_idx
  on production_plan_imports (status, created_at desc);

create table if not exists production_plan_rows (
  id uuid primary key default gen_random_uuid(),
  source_file_version_id uuid not null references production_plan_sources(id) on delete restrict,
  source_row_number integer not null check (source_row_number > 0),
  order_no text,
  base_plan_number text not null check (btrim(base_plan_number) <> ''),
  base_plan_number_normalized text generated always as (upper(btrim(base_plan_number))) stored,
  is_active boolean not null default true,
  imported_data jsonb not null default '{}'::jsonb check (jsonb_typeof(imported_data) = 'object'),
  effective_data jsonb not null default '{}'::jsonb check (jsonb_typeof(effective_data) = 'object'),
  manual_adjustments jsonb not null default '{}'::jsonb check (jsonb_typeof(manual_adjustments) = 'object'),
  row_fingerprint text not null check (row_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_file_version_id, source_row_number)
);

create index if not exists production_plan_rows_active_idx
  on production_plan_rows (is_active, base_plan_number_normalized)
  where is_active;
create index if not exists production_plan_rows_source_idx
  on production_plan_rows (source_file_version_id);

create table if not exists production_plan_schedule_values (
  id uuid primary key default gen_random_uuid(),
  row_id uuid not null references production_plan_rows(id) on delete cascade,
  schedule_date date not null,
  shift text not null check (shift in ('day','night')),
  quantity numeric not null check (quantity >= 0),
  source_column text,
  created_at timestamptz not null default now(),
  unique (row_id, schedule_date, shift)
);

create index if not exists production_plan_schedule_row_idx
  on production_plan_schedule_values (row_id);

create table if not exists production_plan_auxiliary_rows (
  id uuid primary key default gen_random_uuid(),
  source_file_version_id uuid not null references production_plan_sources(id) on delete cascade,
  sheet_name text not null default 'Sheet1',
  source_row_number integer not null check (source_row_number > 0),
  line text,
  row_type text not null check (row_type in ('allocation_quantity','transfer_hours','total_working_hours')),
  canonical_data jsonb not null default '{}'::jsonb check (jsonb_typeof(canonical_data) = 'object'),
  raw_data jsonb not null default '{}'::jsonb check (jsonb_typeof(raw_data) = 'object'),
  row_fingerprint text not null check (row_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  unique (source_file_version_id, sheet_name, source_row_number)
);

create table if not exists production_plan_manual_adjustments (
  id uuid primary key default gen_random_uuid(),
  row_id uuid not null references production_plan_rows(id) on delete cascade,
  field_name text not null,
  adjusted_value jsonb not null,
  reason text not null check (btrim(reason) <> ''),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists production_plan_adjustments_active_uidx
  on production_plan_manual_adjustments (row_id, field_name)
  where is_active;
