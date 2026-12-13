create extension if not exists pgcrypto;

create table if not exists misjudgment_records (
  id uuid primary key default gen_random_uuid(),
  record_id text not null unique,
  record_date date,
  period_type text not null check (period_type in ('daily', 'weekly', 'monthly')),
  period_label text not null,
  shift text,
  line text not null check (line <> 'ALL'),
  metric_label text not null default 'NG Rate',
  internal_model text,
  external_model text,
  destination text,
  production_quantity integer check (production_quantity is null or production_quantity >= 0),
  ng_quantity integer check (ng_quantity is null or ng_quantity >= 0),
  misjudgment_quantity integer check (misjudgment_quantity is null or misjudgment_quantity >= 0),
  misjudgment_rate numeric check (misjudgment_rate is null or misjudgment_rate >= 0),
  target numeric check (target is null or target >= 0),
  responsible text,
  comments text,
  source text not null,
  source_row_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create unique index if not exists misjudgment_records_source_unique
  on misjudgment_records (source, period_type, line, period_label)
  where deleted_at is null;

create index if not exists misjudgment_records_date_idx
  on misjudgment_records (record_date);

create index if not exists misjudgment_records_line_idx
  on misjudgment_records (line);

create table if not exists shift_checklists (
  id uuid primary key default gen_random_uuid(),
  record_id text not null unique,
  checklist_date date not null,
  checklist_time time,
  shift text not null,
  responsible text,
  general_comment text,
  source text not null default 'web',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists checklist_lines (
  id uuid primary key default gen_random_uuid(),
  checklist_id uuid not null references shift_checklists(id),
  line text not null,
  status text not null,
  review_date date,
  review_time time,
  comment text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (checklist_id, line)
);

create table if not exists evidence_files (
  id uuid primary key default gen_random_uuid(),
  related_record_id uuid not null,
  related_record_type text not null,
  line text,
  file_category text not null,
  bucket text not null,
  object_key text not null unique,
  original_name text,
  mime_type text,
  file_size bigint check (file_size is null or file_size >= 0),
  checksum text,
  uploaded_by text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create or replace view misjudgment_daily_overview as
select
  record_date,
  line,
  metric_label,
  misjudgment_rate,
  target,
  case when target is null then null else misjudgment_rate - target end as target_delta
from misjudgment_records
where period_type = 'daily'
  and deleted_at is null;

create or replace view misjudgment_weekly_overview as
select
  period_label,
  line,
  metric_label,
  misjudgment_rate,
  target,
  case when target is null then null else misjudgment_rate - target end as target_delta
from misjudgment_records
where period_type = 'weekly'
  and deleted_at is null;

create or replace view misjudgment_monthly_overview as
select
  period_label,
  line,
  metric_label,
  misjudgment_rate,
  target,
  case when target is null then null else misjudgment_rate - target end as target_delta
from misjudgment_records
where period_type = 'monthly'
  and deleted_at is null;

create or replace view misjudgment_line_summary as
select
  period_type,
  line,
  avg(misjudgment_rate) as average_rate,
  max(misjudgment_rate) as max_rate,
  min(misjudgment_rate) as min_rate,
  avg(target) as average_target,
  count(*) as record_count
from misjudgment_records
where deleted_at is null
group by period_type, line;
