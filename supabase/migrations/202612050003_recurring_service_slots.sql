begin;

create table public.recurring_services (
  id uuid primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  anchor_start timestamptz not null,
  anchor_slot integer not null default 0 check (anchor_slot >= 0),
  frequency public.recurrence_frequency not null check (frequency <> 'custom'),
  interval_count integer not null check (interval_count between 1 and 999),
  ends_on date,
  max_occurrences integer check (max_occurrences > 0),
  scope_of_work text,
  visit_duration interval not null check (visit_duration > interval '0 seconds'),
  default_crew uuid[] not null default '{}',
  unique (id, business_id),
  foreign key (id, business_id) references public.jobs(id, business_id)
    deferrable initially deferred
);

alter table public.jobs
  add column recurring_service_id uuid,
  add column recurring_slot integer check (recurring_slot >= 0),
  add column planned_start timestamptz,
  add constraint jobs_recurring_service_fk foreign key (recurring_service_id, business_id)
    references public.recurring_services(id, business_id),
  add constraint jobs_all_recurring_slot_fields
    check (num_nonnulls(recurring_service_id, recurring_slot, planned_start) in (0, 3)),
  add constraint jobs_unique_recurring_slot unique (recurring_service_id, recurring_slot);

alter table public.recurring_services enable row level security;
revoke all on public.recurring_services from public, anon, authenticated;
-- Series data is exposed through the tenant-scoped visit rows and authorised RPCs.

create function public.recurring_slot_start(
  anchor timestamptz, frequency public.recurrence_frequency, step integer, zone text
)
returns timestamptz language sql stable strict set search_path = '' as $$
  select ((anchor at time zone zone) + step * case frequency
    when 'daily' then interval '1 day'
    when 'weekly' then interval '1 week'
    when 'monthly' then interval '1 month'
    when 'yearly' then interval '1 year'
  end) at time zone zone;
$$;

create function public.register_recurring_service(root public.jobs, rec public.job_recurrences)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.recurring_services (id, business_id, anchor_start, frequency, interval_count,
    ends_on, max_occurrences, scope_of_work, visit_duration, default_crew)
  values (root.id, root.business_id, root.scheduled_start, rec.frequency, rec.interval_count, rec.ends_on, rec.max_occurrences,
    root.scope_of_work, coalesce(root.scheduled_end - root.scheduled_start, interval '1 hour'),
    array(select a.profile_id from public.job_assignments a where a.job_id = root.id and a.business_id = root.business_id
      order by a.is_lead desc, a.profile_id))
  on conflict (id) do nothing;

  update public.jobs set recurring_service_id = root.id, recurring_slot = 0, planned_start = root.scheduled_start
    where id = root.id and recurring_service_id is null;
end;
$$;

-- Adopt only chains whose recorded slots, identity and rule all agree with the
-- original appointment. Keep custom, moved, branched and incomplete chains on
-- the existing completion path for explicit review.
do $$
declare
  root public.jobs%rowtype;
  rule public.job_recurrences%rowtype;
  chain_ids uuid[];
  valid_chain boolean;
begin
  for root in
    select j.* from public.jobs j join public.job_recurrences r on r.job_id = j.id
    where j.recurrence_parent_job_id is null and j.scheduled_start is not null and j.service_address_id is not null
      and r.frequency <> 'custom' and r.by_weekday is null and r.by_month_day is null and r.custom_rrule is null
      and r.starts_on = (j.scheduled_start at time zone j.schedule_timezone)::date
      and (j.recurrence_instance_date is null
        or j.recurrence_instance_date = (j.scheduled_start at time zone j.schedule_timezone)::date)
  loop
    select * into rule from public.job_recurrences where job_id = root.id;
    with recursive chain as (
      select root.id as visit_id, 0 as slot
      union all
      select j.id, c.slot + 1 from public.jobs j join chain c on j.recurrence_parent_job_id = c.visit_id
    )
    select array_agg(j.id order by c.slot), bool_and(
      (j.business_id, j.client_id, j.service_address_id, j.job_request_id, j.schedule_timezone)
        is not distinct from (root.business_id, root.client_id, root.service_address_id, root.job_request_id, root.schedule_timezone)
      and coalesce(j.scheduled_start = public.recurring_slot_start(
        root.scheduled_start, rule.frequency, c.slot * rule.interval_count, root.schedule_timezone), false)
      and (c.slot = 0 or coalesce(j.recurrence_instance_date = (j.scheduled_start at time zone j.schedule_timezone)::date, false))
      and r.job_id is not null and (r.frequency, r.interval_count, r.ends_on, r.max_occurrences)
        is not distinct from (rule.frequency, rule.interval_count, rule.ends_on, rule.max_occurrences)
      and r.by_weekday is null and r.by_month_day is null and r.custom_rrule is null
      and (select count(*) from public.jobs child where child.recurrence_parent_job_id = j.id) <= 1
    ) into chain_ids, valid_chain
    from chain c join public.jobs j on j.id = c.visit_id left join public.job_recurrences r on r.job_id = j.id;

    if valid_chain then
      perform public.register_recurring_service(root, rule);
      update public.jobs j set recurring_service_id = root.id, recurring_slot = entries.position - 1,
        planned_start = j.scheduled_start
      from unnest(chain_ids) with ordinality entries(visit_id, position)
      where j.id = entries.visit_id and entries.position > 1;
    end if;
  end loop;
end;
$$;

create function public.materialize_recurring_visits(service_id uuid, keep_first boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  service public.recurring_services%rowtype;
  template public.jobs%rowtype;
  previous_id uuid;
  previous_slot integer;
  slot integer;
  start_at timestamptz;
  planned_on date;
  today date;
  new_id uuid;
  generated integer := 0;
begin
  select * into service from public.recurring_services where id = service_id for update;
  if not found then return; end if;
  select * into template from public.jobs where id = service.id;
  if not exists (
    select 1 from public.clients c join public.client_addresses a on a.client_id = c.id and a.business_id = c.business_id
    where c.id = template.client_id and c.business_id = service.business_id and c.archived_at is null
      and a.id = template.service_address_id and a.is_active
  ) then return; end if;

  select j.id, j.recurring_slot into previous_id, previous_slot
    from public.jobs j where j.recurring_service_id = service.id order by j.recurring_slot desc limit 1;
  slot := greatest(previous_slot, service.anchor_slot) + 1;
  today := (now() at time zone template.schedule_timezone)::date;
  loop
    exit when service.max_occurrences is not null and slot >= service.max_occurrences;
    start_at := public.recurring_slot_start(service.anchor_start, service.frequency,
      (slot - service.anchor_slot) * service.interval_count, template.schedule_timezone);
    planned_on := (start_at at time zone template.schedule_timezone)::date;
    exit when service.ends_on is not null and planned_on > service.ends_on;
    exit when planned_on > today + 42 and not (keep_first and slot = previous_slot + 1);
    -- Elapsed slots that were never booked are skipped when refreshing the horizon.
    if planned_on >= today or (keep_first and slot = previous_slot + 1) then
      insert into public.jobs (business_id, client_id, client_contact_id, service_address_id,
        recurrence_parent_job_id, recurrence_instance_date, recurring_service_id, recurring_slot, planned_start,
        status, priority, title, scope_of_work, scheduled_start, scheduled_end, schedule_timezone, created_by)
      values (service.business_id, template.client_id, template.client_contact_id, template.service_address_id,
        previous_id, planned_on, service.id, slot, start_at, 'scheduled', template.priority,
        template.title, service.scope_of_work, start_at, start_at + service.visit_duration, template.schedule_timezone, template.created_by)
      on conflict on constraint jobs_unique_recurring_slot do nothing returning id into new_id;

      if new_id is not null then
        insert into public.job_assignments (business_id, job_id, profile_id, is_lead, assigned_by)
        select service.business_id, new_id, p.id, row_number() over (order by crew.position) = 1, template.created_by
        from unnest(service.default_crew) with ordinality crew(profile_id, position)
          join public.profiles p on p.id = crew.profile_id and p.business_id = service.business_id and p.is_active;

        insert into public.job_recurrences (job_id, business_id, frequency, interval_count, starts_on, ends_on, max_occurrences)
        values (new_id, service.business_id, service.frequency, service.interval_count, planned_on, service.ends_on, service.max_occurrences);
        previous_id := new_id;
        generated := generated + 1;
      end if;
    end if;
    exit when generated >= 43;
    slot := slot + 1;
  end loop;
end;
$$;

alter function public.spawn_next_recurring_job(uuid) rename to spawn_legacy_recurring_job;

create function public.spawn_next_recurring_job(p_job_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  visit public.jobs%rowtype;
  next_id uuid;
begin
  select * into visit from public.jobs where id = p_job_id;
  if not found or visit.status <> 'completed' then return null; end if;
  if visit.recurring_service_id is null then return public.spawn_legacy_recurring_job(p_job_id); end if;
  select id into next_id from public.jobs
    where recurring_service_id = visit.recurring_service_id and recurring_slot > visit.recurring_slot
      and status in ('scheduled', 'in_progress', 'paused')
    order by recurring_slot limit 1;
  perform public.materialize_recurring_visits(visit.recurring_service_id, next_id is null);
  if next_id is not null then return next_id; end if;
  select id into next_id from public.jobs
    where recurring_service_id = visit.recurring_service_id and recurring_slot > visit.recurring_slot
      and status in ('scheduled', 'in_progress', 'paused')
    order by recurring_slot limit 1;
  return next_id;
end;
$$;

create or replace function public.advance_completed_job()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.spawn_next_recurring_job(new.id);
  return new;
end;
$$;

create function public.move_future_recurring_visits(
  target_business_id uuid, target_job_id uuid, new_start timestamptz, expected_updated_at timestamptz
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  visit public.jobs%rowtype;
  service public.recurring_services%rowtype;
  row_value public.jobs%rowtype;
  planned timestamptz;
begin
  if not public.can_manage_business(target_business_id) then
    raise exception 'Only managers can reschedule future visits' using errcode = '42501';
  end if;
  if new_start is null then raise exception 'Choose a date and time for future visits.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('recurrence:' || target_business_id::text, 0));
  select * into visit from public.jobs where id = target_job_id and business_id = target_business_id for update;
  if not found or visit.recurring_service_id is null or visit.status in ('completed', 'cancelled') then
    raise exception 'Choose an active visit in a recurring service.';
  end if;
  if visit.updated_at is distinct from expected_updated_at then
    raise exception 'This job changed after it was opened. Reload it and try again.';
  end if;

  select * into service from public.recurring_services where id = visit.recurring_service_id for update;
  if visit.recurring_slot < service.anchor_slot or exists (
    select 1 from public.jobs j where j.recurring_service_id = service.id
      and j.recurring_slot > visit.recurring_slot and j.status = 'completed'
  ) then raise exception 'Choose a visit after the most recent completed visit or series change.'; end if;
  if service.ends_on is not null and (new_start at time zone visit.schedule_timezone)::date > service.ends_on then
    raise exception 'The new date must be before or on the end date of the recurring service.';
  end if;
  if exists (select 1 from public.jobs j where j.recurring_service_id = service.id
    and j.recurring_slot < visit.recurring_slot and j.planned_start >= new_start) then
    raise exception 'The new date must follow the earlier planned visits.';
  end if;

  update public.recurring_services set anchor_start = new_start, anchor_slot = visit.recurring_slot
    where id = service.id;

  for row_value in select * from public.jobs where recurring_service_id = service.id and recurring_slot >= visit.recurring_slot
    and status not in ('completed', 'cancelled') order by recurring_slot
  loop
    planned := public.recurring_slot_start(new_start, service.frequency,
      (row_value.recurring_slot - visit.recurring_slot) * service.interval_count, visit.schedule_timezone);
    -- Terminal and cleared visits retain their history. Slots outside the original
    -- end date are cancelled rather than silently deleted.
    if service.ends_on is not null and (planned at time zone visit.schedule_timezone)::date > service.ends_on then
      update public.jobs set status = 'cancelled' where id = row_value.id;
    else
      update public.jobs set planned_start = planned,
        scheduled_start = case when row_value.id = visit.id or row_value.scheduled_start is not null then planned end,
        scheduled_end = case when row_value.id = visit.id or row_value.scheduled_start is not null
          then planned + coalesce(row_value.scheduled_end - row_value.scheduled_start, interval '1 hour') end,
        status = case when row_value.id = visit.id and row_value.status = 'unscheduled'
          then 'scheduled'::public.job_status else row_value.status end
      where id = row_value.id;
    end if;
  end loop;
  perform public.materialize_recurring_visits(service.id);
  return service.id;
end;
$$;

create function public.refresh_recurring_visits()
returns void language plpgsql security definer set search_path = '' as $$
declare
  tenant uuid := public.current_business_id();
  service_id uuid;
begin
  if tenant is null or not public.is_business_member(tenant) then
    raise exception 'A business membership is required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('recurrence:' || tenant::text, 0));
  for service_id in
    select s.id from public.recurring_services s where s.business_id = tenant
      and (public.can_manage_business(tenant) or auth.uid() = any(s.default_crew))
    order by s.id
  loop
    perform public.materialize_recurring_visits(service_id);
  end loop;
end;
$$;

revoke all on function public.recurring_slot_start(timestamptz, public.recurrence_frequency, integer, text),
  public.register_recurring_service(public.jobs, public.job_recurrences),
  public.materialize_recurring_visits(uuid, boolean), public.spawn_legacy_recurring_job(uuid),
  public.spawn_next_recurring_job(uuid), public.move_future_recurring_visits(uuid, uuid, timestamptz, timestamptz),
  public.refresh_recurring_visits() from public, anon, authenticated;
grant execute on function public.move_future_recurring_visits(uuid, uuid, timestamptz, timestamptz),
  public.refresh_recurring_visits() to authenticated;

drop function public.update_work_job(uuid, uuid, public.job_status, text, public.recurrence_frequency, integer, boolean, timestamptz, timestamptz);

create function public.update_work_job(
  target_business_id uuid,
  target_job_id uuid,
  target_status public.job_status,
  job_notes text,
  recurrence_frequency public.recurrence_frequency,
  recurrence_interval integer,
  change_schedule boolean,
  new_start timestamptz,
  expected_updated_at timestamptz default null,
  change_recurrence boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  job public.jobs%rowtype;
  manager boolean := public.can_manage_business(target_business_id);
  next_id uuid;
  rule public.job_recurrences%rowtype;
  start_value timestamptz;
  end_value timestamptz;
  first_schedule boolean;
begin
  if not manager and not (
    public.current_business_role() = 'technician'
      and public.is_assigned_to_job(target_job_id, target_business_id)
  ) then
    raise exception 'You do not have permission to update this job' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('recurrence:' || target_business_id::text, 0));
  select * into job from public.jobs where id = target_job_id
    and business_id = target_business_id for update;
  if not found then raise exception 'Job could not be found'; end if;
  if expected_updated_at is not null and job.updated_at is distinct from expected_updated_at then
    if job.status = 'completed' and target_status = 'completed' then
      return public.spawn_next_recurring_job(job.id);
    end if;
    raise exception 'This job changed after it was opened. Reload it and try again.';
  end if;
  if target_status is null then raise exception 'Choose a job status'; end if;

  if job.status in ('completed', 'cancelled') then
    if job.status is distinct from target_status then
      raise exception 'Completed or cancelled jobs cannot be moved';
    end if;
    if manager and job.internal_instructions is distinct from nullif(job_notes, '') then
      update public.jobs set internal_instructions = nullif(job_notes, '')
        where id = target_job_id and business_id = target_business_id;
    end if;
  elsif manager then
    first_schedule := job.scheduled_start is null and change_schedule and new_start is not null;
    start_value := case when target_status = 'unscheduled' then null when change_schedule then new_start else job.scheduled_start end;
    end_value := case when start_value is null then null when start_value = job.scheduled_start then job.scheduled_end
      else start_value + coalesce(job.scheduled_end - job.scheduled_start, interval '1 hour') end;

    if job.recurring_service_id is not null or not change_recurrence then
      -- A visit-level update leaves the series rule intact.
      null;
    elsif recurrence_frequency is null then
      delete from public.job_recurrences where job_id = target_job_id and business_id = target_business_id;
    else
      if recurrence_frequency not in ('weekly', 'monthly') or recurrence_interval not between 1 and 4
        or recurrence_interval is null then
        raise exception 'Choose a supported job repeat interval';
      end if;
      insert into public.job_recurrences (job_id, business_id, frequency, interval_count, starts_on)
      values (target_job_id, target_business_id, recurrence_frequency, recurrence_interval,
        coalesce((start_value at time zone job.schedule_timezone)::date, (now() at time zone job.schedule_timezone)::date))
      on conflict (job_id) do update set frequency = excluded.frequency, interval_count = excluded.interval_count,
        starts_on = least(excluded.starts_on, coalesce(public.job_recurrences.ends_on, excluded.starts_on));
    end if;

    if change_recurrence and target_status = 'completed' and job.recurring_service_id is null and job.scheduled_start is not null
      and job.recurrence_parent_job_id is null and job.service_address_id is not null
      and not exists (select 1 from public.jobs j where j.recurrence_parent_job_id = job.id) then
      select * into rule from public.job_recurrences r where r.job_id = job.id
        and r.frequency <> 'custom' and r.by_weekday is null and r.by_month_day is null and r.custom_rrule is null;
      if found then perform public.register_recurring_service(job, rule); end if;
    end if;

    update public.jobs set status = target_status, internal_instructions = nullif(job_notes, ''),
      scheduled_start = start_value, scheduled_end = end_value
      where id = target_job_id and business_id = target_business_id;

    if job.recurring_service_id is null and target_status not in ('completed', 'cancelled') then
      select * into job from public.jobs where id = target_job_id and business_id = target_business_id;
      if job.scheduled_start is not null and job.recurrence_parent_job_id is null and job.service_address_id is not null
        and (change_recurrence or first_schedule) and not exists (select 1 from public.jobs j where j.recurrence_parent_job_id = job.id) then
        select * into rule from public.job_recurrences r where r.job_id = job.id
          and r.frequency <> 'custom' and r.by_weekday is null and r.by_month_day is null and r.custom_rrule is null;
        if found then
          perform public.register_recurring_service(job, rule);
          perform public.materialize_recurring_visits(job.id);
        end if;
      end if;
    end if;
  elsif job.status is distinct from target_status then
    -- Existing technician trigger enforces the role-specific transition graph.
    update public.jobs set status = target_status
      where id = target_job_id and business_id = target_business_id;
  end if;

  if target_status = 'completed' then
    next_id := public.spawn_next_recurring_job(target_job_id);
  end if;
  return next_id;
end;
$$;

revoke all on function public.update_work_job(uuid, uuid, public.job_status, text, public.recurrence_frequency, integer, boolean, timestamptz, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.update_work_job(uuid, uuid, public.job_status, text, public.recurrence_frequency, integer, boolean, timestamptz, timestamptz, boolean) to authenticated;

-- A recurring occurrence is kept for schedule and billing history. Office users may cancel it.
create function public.keep_recurring_visit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.recurring_service_id is not null then
    raise exception 'Cancel the recurring visit to keep its schedule history.';
  end if;
  return old;
end;
$$;
create trigger jobs_keep_recurring_visit before delete on public.jobs
  for each row execute function public.keep_recurring_visit();
revoke all on function public.keep_recurring_visit() from public, anon, authenticated;

commit;
