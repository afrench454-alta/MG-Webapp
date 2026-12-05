begin;

create function pg_temp.reject_test_successor() returns trigger language plpgsql as $$
begin
  if new.scope_of_work = 'Synthetic blocked successor' and new.recurring_slot > 0 then
    raise exception 'Simulated successor write failure';
  end if;
  return new;
end;
$$;
create trigger test_recurring_write_failure before insert on public.jobs
  for each row execute function pg_temp.reject_test_successor();

set local role authenticated;

do $$
declare
  tenant constant uuid := 'ce000000-0000-4000-8000-000000000001';
  owner_id constant uuid := 'ce000000-0000-4000-8000-000000000011';
  assigned_id constant uuid := 'ce000000-0000-4000-8000-000000000013';
  other_tenant_id constant uuid := 'ce000000-0000-4000-8000-000000000021';
  slot_zero timestamptz := ((now() at time zone 'Australia/Brisbane')::date + time '09:00') at time zone 'Australia/Brisbane';
  series_id uuid;
  next_id uuid;
  cancelled_id uuid;
  capped_id uuid;
  blocked_id uuid;
  version timestamptz;
  next_version timestamptz;
  visits integer;
begin
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  series_id := public.schedule_work_job(tenant, jsonb_build_object(
    'category', 'Lawn Mowing', 'scope', 'Recurring SQL fixture', 'scheduledStart', slot_zero,
    'inlineClient', jsonb_build_object('name', 'Synthetic recurring customer', 'siteAddress', '2 Example Way'),
    'profileIds', jsonb_build_array(assigned_id)));
  perform public.update_work_job(tenant, series_id, 'scheduled', 'Visit-specific instructions', 'weekly', 2, false, null);
  select count(*) into visits from public.jobs where recurring_service_id = series_id;
  if visits <> 4 then raise exception 'Expected the original and three prebooked fortnightly visits'; end if;
  select id, updated_at into next_id, next_version from public.jobs
    where recurring_service_id = series_id and recurring_slot = 1;

  perform public.update_work_job(tenant, series_id, 'scheduled', 'Visit-specific instructions', null, null, true,
    slot_zero + interval '3 days', null, false);
  if not exists (select 1 from public.jobs where id = series_id and planned_start = slot_zero
    and scheduled_start = slot_zero + interval '3 days') then raise exception 'Single move changed the planned anchor'; end if;
  if not exists (select 1 from public.jobs where id = next_id and scheduled_start = slot_zero + interval '14 days'
    and internal_instructions is null and scope_of_work = 'Recurring SQL fixture') then
    raise exception 'Single move changed the next appointment or copied visit notes';
  end if;

  perform public.refresh_recurring_visits();
  perform public.refresh_recurring_visits();
  if visits <> (select count(*) from public.jobs where recurring_service_id = series_id) then
    raise exception 'Refreshing produced duplicate appointments';
  end if;

  select updated_at into version from public.jobs where id = series_id;
  perform set_config('request.jwt.claim.sub', assigned_id::text, true);
  if public.update_work_job(tenant, series_id, 'completed', '', null, null, false, null, version, false)
    is distinct from next_id then raise exception 'Assigned technician could not complete the scheduled visit'; end if;
  if public.update_work_job(tenant, series_id, 'completed', '', null, null, false, null, version, false)
    is distinct from next_id then raise exception 'Completion retry did not return the same successor'; end if;
  if visits <> (select count(*) from public.jobs where recurring_service_id = series_id) then
    raise exception 'Completion retry duplicated a prebooked slot';
  end if;
  begin
    perform public.move_future_recurring_visits(tenant, next_id, slot_zero + interval '17 days', next_version);
    raise exception using errcode = 'XX000', message = 'Technician could manage the series';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', other_tenant_id::text, true);
  if exists (select 1 from public.jobs where recurring_service_id = series_id) then raise exception 'Another tenant read visits'; end if;
  begin
    perform public.update_work_job(tenant, next_id, 'completed', '', null, null, false, null);
    raise exception using errcode = 'XX000', message = 'Another tenant completed a visit';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  select id into cancelled_id from public.jobs where recurring_service_id = series_id and recurring_slot = 2;
  perform public.update_work_job(tenant, cancelled_id, 'cancelled', '', null, null, false, null, null, false);
  perform public.move_future_recurring_visits(tenant, next_id, slot_zero + interval '17 days', next_version);
  if not exists (select 1 from public.jobs where id = series_id and status = 'completed'
    and planned_start = slot_zero and scheduled_start = slot_zero + interval '3 days') then
    raise exception 'Future edit changed completed history';
  end if;
  if not exists (select 1 from public.jobs where id = next_id and scheduled_start = slot_zero + interval '17 days')
    or not exists (select 1 from public.jobs where recurring_service_id = series_id and recurring_slot = 3
      and scheduled_start = slot_zero + interval '45 days')
    or not exists (select 1 from public.jobs where id = cancelled_id and status = 'cancelled'
      and scheduled_start = slot_zero + interval '28 days') then
    raise exception 'Future edit lost the cadence or changed a cancelled slot';
  end if;

  capped_id := public.schedule_work_job(tenant, jsonb_build_object(
    'category', 'Lawn Mowing', 'scope', 'Capped series', 'scheduledStart', slot_zero,
    'inlineClient', jsonb_build_object('name', 'Synthetic capped service', 'siteAddress', '3 Example Way')));
  insert into public.job_recurrences (job_id, business_id, frequency, interval_count, starts_on, ends_on, max_occurrences)
    values (capped_id, tenant, 'weekly', 1, (slot_zero at time zone 'Australia/Brisbane')::date,
      (slot_zero at time zone 'Australia/Brisbane')::date + 12, 2);
  perform public.update_work_job(tenant, capped_id, 'scheduled', '', 'weekly', 1, false, null);
  perform public.refresh_recurring_visits();
  if (select count(*) from public.jobs where recurring_service_id = capped_id) <> 2
    or exists (select 1 from public.jobs where recurring_service_id = capped_id and planned_start > slot_zero + interval '12 days')
  then raise exception 'Series scheduled beyond its limits'; end if;

  blocked_id := public.schedule_work_job(tenant, jsonb_build_object(
    'category', 'Lawn Mowing', 'scope', 'Synthetic blocked successor',
    'scheduledStart', slot_zero + interval '50 days',
    'inlineClient', jsonb_build_object('name', 'Synthetic rollback service', 'siteAddress', '4 Example Way'),
    'profileIds', jsonb_build_array(assigned_id)));
  perform public.update_work_job(tenant, blocked_id, 'scheduled', '', 'weekly', 2, false, null);
  perform set_config('request.jwt.claim.sub', assigned_id::text, true);
  begin
    perform public.update_work_job(tenant, blocked_id, 'completed', '', null, null, false, null, null, false);
    raise exception using errcode = 'XX000', message = 'A failed successor write committed completion';
  exception when raise_exception then
    if sqlerrm <> 'Simulated successor write failure' then raise; end if;
  end;
  if not exists (select 1 from public.jobs where id = blocked_id and status = 'scheduled' and actual_completed_at is null)
    or (select count(*) from public.jobs where recurring_service_id = blocked_id) <> 1 then
    raise exception 'Completion and successor creation did not roll back together';
  end if;
end;
$$;

reset role;
do $$
begin
  if public.recurring_slot_start('2027-01-31 09:00+10', 'monthly', 1, 'Australia/Brisbane')
      <> '2027-02-28 09:00+10'::timestamptz
    or public.recurring_slot_start('2027-01-31 09:00+10', 'monthly', 2, 'Australia/Brisbane')
      <> '2027-03-31 09:00+10'::timestamptz then
    raise exception 'Monthly slots must clamp February and recover the anchor date in Brisbane';
  end if;
end;
$$;

rollback;
