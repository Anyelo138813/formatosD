do $$
declare
  function_sql text;
begin
  select pg_get_functiondef('public.validate_production_plan_import(uuid)'::regprocedure)
  into function_sql;

  if function_sql is null then
    raise exception 'public.validate_production_plan_import(uuid) was not found';
  end if;

  function_sql := replace(
    function_sql,
    '''blocking'', f.field_name, v.canonical_data -> f.field_name, s.canonical_data -> f.field_name',
    'case when f.field_name = ''customerModel'' then ''warning'' else ''blocking'' end, f.field_name, v.canonical_data -> f.field_name, s.canonical_data -> f.field_name'
  );

  if function_sql not like '%field_name = ''customerModel'' then ''warning''%' then
    raise exception 'Could not update customerModel conflict severity';
  end if;

  execute function_sql;
end;
$$;

alter function public.validate_production_plan_import(uuid)
set statement_timeout = '60s';

update public.production_plan_import_conflicts
set severity = 'warning'
where conflict_type = 'incompatible_model_change'
  and field_name = 'customerModel'
  and severity = 'blocking';

update public.production_plan_import_items item
set classification = case
  when item.lot_id is null then 'new'
  when item.previous_fingerprint = item.incoming_fingerprint then 'unchanged'
  else 'modified'
end
where item.classification = 'conflict'
  and not exists (
    select 1
    from public.production_plan_import_conflicts conflict
    where conflict.import_id = item.import_id
      and conflict.staging_row_id = item.staging_row_id
      and conflict.severity = 'blocking'
  );

with conflict_counts as (
  select
    import_id,
    count(*) filter (where severity = 'blocking') as blocking_count,
    count(*) as conflict_count,
    count(*) filter (where conflict_type = 'source_changed_under_manual_override') as manual_warning_count
  from public.production_plan_import_conflicts
  group by import_id
)
update public.production_plan_imports i
set
  blocking_conflict_count = coalesce(conflict_counts.blocking_count, 0),
  conflict_count = coalesce(conflict_counts.conflict_count, 0),
  manual_adjustment_warning_count = coalesce(conflict_counts.manual_warning_count, 0),
  status = case
    when i.status = 'invalid'
      and coalesce(conflict_counts.blocking_count, 0) = 0
      and i.rejected_count = 0
    then 'ready'
    else i.status
  end,
  updated_at = now()
from conflict_counts
where i.id = conflict_counts.import_id
  and i.status in ('uploaded', 'staging', 'invalid', 'ready');
