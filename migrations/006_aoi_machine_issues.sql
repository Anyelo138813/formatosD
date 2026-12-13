create table if not exists aoi_machine_issues (
  id uuid primary key default gen_random_uuid(),
  record_id text not null unique,
  issue_date date not null,
  line_station text,
  model_reference text,
  component_name text,
  software_version text,
  issue_description text,
  reproduction_condition text,
  vendor_request text,
  impact_level text,
  status text,
  responsible text,
  comments text,
  source text not null default 'web',
  source_row_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create unique index if not exists aoi_machine_issues_source_unique
  on aoi_machine_issues (source, source_row_id)
  where deleted_at is null and source_row_id is not null;

create index if not exists aoi_machine_issues_date_idx
  on aoi_machine_issues (issue_date);

create index if not exists aoi_machine_issues_line_idx
  on aoi_machine_issues (line_station);

create index if not exists aoi_machine_issues_status_idx
  on aoi_machine_issues (status);
