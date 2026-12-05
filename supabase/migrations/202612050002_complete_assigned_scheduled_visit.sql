begin;

create or replace function public.guard_technician_job_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_role public.app_role;
begin
  if new.business_id is distinct from old.business_id then
    raise exception 'A job cannot be moved between businesses';
  end if;

  actor_role := public.current_business_role();
  if actor_role is distinct from 'technician' then
    return new;
  end if;

  if not public.is_assigned_to_job(old.id, old.business_id) then
    raise exception 'Technicians can only update jobs assigned to them';
  end if;

  if (to_jsonb(new) - array['status', 'actual_started_at', 'actual_completed_at', 'updated_at'])
     is distinct from
     (to_jsonb(old) - array['status', 'actual_started_at', 'actual_completed_at', 'updated_at']) then
    raise exception 'Technicians may only update job execution status and actual timestamps';
  end if;

  if old.status is distinct from new.status and not (
    (old.status in ('unscheduled', 'scheduled') and new.status = 'in_progress')
    or (old.status = 'scheduled' and new.status = 'completed')
    or (old.status = 'in_progress' and new.status in ('paused', 'completed'))
    or (old.status = 'paused' and new.status in ('in_progress', 'completed'))
  ) then
    raise exception 'This job status transition is not available to technicians';
  end if;

  return new;
end;
$$;

commit;
