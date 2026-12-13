create table if not exists change_records (
  id uuid primary key default gen_random_uuid(),
  record_id text not null unique,
  change_date date not null,
  change_time time,
  shift text,
  responsible text,
  line text,
  internal_model text,
  external_model text,
  destination text,
  change_type text,
  pfa_corrected text,
  pfa_comment text,
  template_object text,
  exact_object text,
  detection_parameter text,
  adjustments jsonb not null default '[]'::jsonb,
  reason text,
  action_taken text,
  expected_result text,
  source text not null default 'web',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists change_records_date_idx
  on change_records (change_date);

create index if not exists change_records_line_idx
  on change_records (line);
