create table if not exists template_records (
  id uuid primary key default gen_random_uuid(),
  record_id text not null unique,
  template_date date not null,
  template_time time,
  shift text,
  responsible text,
  line text,
  internal_model text,
  external_model text,
  destinations jsonb not null default '[]'::jsonb,
  required_objects jsonb not null default '[]'::jsonb,
  optional_objects jsonb not null default '[]'::jsonb,
  general_comment text,
  source text not null default 'web',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists template_records_date_idx
  on template_records (template_date);

create index if not exists template_records_line_idx
  on template_records (line);
