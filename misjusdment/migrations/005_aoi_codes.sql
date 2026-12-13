create table if not exists aoi_codes (
  id uuid primary key default gen_random_uuid(),
  line text not null unique,
  device_id text,
  passcode text,
  status text,
  remote_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists aoi_codes_line_idx
  on aoi_codes (line);
