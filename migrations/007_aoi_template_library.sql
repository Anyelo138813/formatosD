create table if not exists aoi_template_library (
  id uuid primary key default gen_random_uuid(),
  line text not null,
  template_name text,
  model text,
  model_normalized text,
  model_base_normalized text,
  bom text,
  recipe_type text,
  nation text,
  save_time_raw text,
  last_used_time_raw text,
  creation_time_raw text,
  source_page text,
  source_file text not null default 'base de datos templates.xlsx',
  source_sheet text not null,
  source_row_number integer not null,
  source_row jsonb not null default '{}'::jsonb,
  imported_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (source_file, source_sheet, source_row_number)
);

create index if not exists aoi_template_library_line_idx
  on aoi_template_library (line);

create index if not exists aoi_template_library_model_idx
  on aoi_template_library (model_normalized);

create index if not exists aoi_template_library_model_base_idx
  on aoi_template_library (model_base_normalized);

create index if not exists aoi_template_library_search_idx
  on aoi_template_library using gin (
    to_tsvector(
      'simple',
      coalesce(line,'') || ' ' ||
      coalesce(template_name,'') || ' ' ||
      coalesce(model,'') || ' ' ||
      coalesce(model_normalized,'') || ' ' ||
      coalesce(model_base_normalized,'') || ' ' ||
      coalesce(nation,'')
    )
  );
