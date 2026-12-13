create table public.annex1_sample_reports (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants(id) on delete restrict,
  report_number text not null,
  status text not null default 'draft' check (status in ('draft', 'completed', 'cancelled')),
  rolling text,
  internal_model text,
  customer_model text,
  line text,
  trial_date date,
  current_version integer not null default 1 check (current_version > 0),
  form_data jsonb not null default '{}'::jsonb check (jsonb_typeof(form_data) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  unique (plant_id, report_number),
  unique (id, plant_id)
);

create table public.annex1_sample_report_versions (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants(id) on delete restrict,
  report_id uuid not null,
  version integer not null check (version > 0),
  form_data jsonb not null check (jsonb_typeof(form_data) = 'object'),
  change_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  foreign key (report_id, plant_id) references public.annex1_sample_reports(id, plant_id) on delete cascade,
  unique (report_id, version),
  unique (report_id, version, plant_id)
);

create table public.annex1_sample_files (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants(id) on delete restrict,
  report_id uuid not null,
  report_version integer not null check (report_version > 0),
  file_kind text not null check (file_kind in ('xlsx', 'pdf')),
  storage_bucket text not null default 'report-files',
  storage_path text not null,
  original_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  foreign key (report_id, report_version, plant_id)
    references public.annex1_sample_report_versions(report_id, version, plant_id) on delete cascade,
  unique (report_id, report_version, file_kind)
);

create index annex1_sample_reports_plant_updated_idx
  on public.annex1_sample_reports (plant_id, updated_at desc);
create index annex1_sample_reports_plant_rolling_idx
  on public.annex1_sample_reports (plant_id, rolling) where rolling is not null;
create index annex1_sample_versions_report_idx
  on public.annex1_sample_report_versions (report_id, version desc);
create index annex1_sample_files_report_idx
  on public.annex1_sample_files (report_id, report_version);

create trigger annex1_sample_reports_set_audit_fields
before insert or update on public.annex1_sample_reports
for each row execute function private.set_audit_fields();

create trigger annex1_sample_versions_set_audit_fields
before insert or update on public.annex1_sample_report_versions
for each row execute function private.set_audit_fields();

create trigger annex1_sample_files_set_audit_fields
before insert or update on public.annex1_sample_files
for each row execute function private.set_audit_fields();

create trigger annex1_sample_reports_audit
after insert or update or delete on public.annex1_sample_reports
for each row execute function private.capture_audit_event();

create trigger annex1_sample_versions_audit
after insert or update or delete on public.annex1_sample_report_versions
for each row execute function private.capture_audit_event();

create trigger annex1_sample_files_audit
after insert or update or delete on public.annex1_sample_files
for each row execute function private.capture_audit_event();

alter table public.annex1_sample_reports enable row level security;
alter table public.annex1_sample_report_versions enable row level security;
alter table public.annex1_sample_files enable row level security;

revoke all on table public.annex1_sample_reports,
  public.annex1_sample_report_versions, public.annex1_sample_files
from public, anon, authenticated;

grant select on table public.annex1_sample_reports,
  public.annex1_sample_report_versions, public.annex1_sample_files
to authenticated;
grant insert, update on table public.annex1_sample_reports,
  public.annex1_sample_report_versions, public.annex1_sample_files
to authenticated;

create policy annex1_sample_reports_select_member on public.annex1_sample_reports
for select to authenticated
using ((select private.has_plant_role(plant_id, array['admin', 'editor', 'viewer'])));

create policy annex1_sample_reports_insert_editor on public.annex1_sample_reports
for insert to authenticated
with check (
  (select private.has_plant_role(plant_id, array['admin', 'editor']))
  and created_by = (select auth.uid())
);

create policy annex1_sample_reports_update_editor on public.annex1_sample_reports
for update to authenticated
using ((select private.has_plant_role(plant_id, array['admin', 'editor'])))
with check (
  (select private.has_plant_role(plant_id, array['admin', 'editor']))
  and updated_by = (select auth.uid())
);

create policy annex1_sample_versions_select_member on public.annex1_sample_report_versions
for select to authenticated
using ((select private.has_plant_role(plant_id, array['admin', 'editor', 'viewer'])));

create policy annex1_sample_versions_insert_editor on public.annex1_sample_report_versions
for insert to authenticated
with check (
  (select private.has_plant_role(plant_id, array['admin', 'editor']))
  and created_by = (select auth.uid())
);

create policy annex1_sample_files_select_member on public.annex1_sample_files
for select to authenticated
using ((select private.has_plant_role(plant_id, array['admin', 'editor', 'viewer'])));

create policy annex1_sample_files_insert_editor on public.annex1_sample_files
for insert to authenticated
with check (
  (select private.has_plant_role(plant_id, array['admin', 'editor']))
  and created_by = (select auth.uid())
);

create or replace function public.save_annex1_sample_version(
  target_report_id uuid,
  target_form_data jsonb,
  target_status text default 'completed',
  target_change_summary text default 'Actualizacion del reporte'
)
returns table (report_id uuid, report_number text, version integer, status text, updated_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_report public.annex1_sample_reports%rowtype;
  next_version integer;
  actor uuid := auth.uid();
begin
  if actor is null then
    raise exception 'Authentication required';
  end if;
  if jsonb_typeof(target_form_data) is distinct from 'object' then
    raise exception 'Form data must be a JSON object';
  end if;
  if target_status not in ('draft', 'completed', 'cancelled') then
    raise exception 'Invalid report status';
  end if;

  select * into current_report
  from public.annex1_sample_reports report
  where report.id = target_report_id
  for update;

  if not found then
    raise exception 'Annex 1 report not found or inaccessible';
  end if;
  if not (select private.has_plant_role(current_report.plant_id, array['admin', 'editor'])) then
    raise exception 'Insufficient permissions';
  end if;

  next_version := current_report.current_version + 1;

  insert into public.annex1_sample_report_versions (
    plant_id, report_id, version, form_data, change_summary, created_by, updated_by
  ) values (
    current_report.plant_id, current_report.id, next_version, target_form_data,
    nullif(btrim(target_change_summary), ''), actor, actor
  );

  update public.annex1_sample_reports report
  set status = target_status,
      rolling = nullif(btrim(target_form_data ->> 'rollingNumber'), ''),
      internal_model = nullif(btrim(target_form_data ->> 'modelName'), ''),
      customer_model = nullif(btrim(target_form_data ->> 'customerModel'), ''),
      line = nullif(btrim(target_form_data ->> 'trialRunLine'), ''),
      trial_date = nullif(target_form_data ->> 'trialDate', '')::date,
      current_version = next_version,
      form_data = target_form_data,
      updated_by = actor
  where report.id = current_report.id;

  return query
  select report.id, report.report_number, report.current_version, report.status, report.updated_at
  from public.annex1_sample_reports report
  where report.id = current_report.id;
end;
$$;

revoke all on function public.save_annex1_sample_version(uuid, jsonb, text, text)
from public, anon;
grant execute on function public.save_annex1_sample_version(uuid, jsonb, text, text)
to authenticated;
