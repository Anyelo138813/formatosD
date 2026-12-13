do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'misjudgment_records'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%ALL%'
  loop
    execute format('alter table public.misjudgment_records drop constraint %I', constraint_name);
  end loop;
end $$;

