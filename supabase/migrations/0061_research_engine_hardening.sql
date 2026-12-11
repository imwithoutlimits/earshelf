-- Durable worker leases, claim evidence and richer research provenance.
alter table research_jobs
  add column if not exists lease_owner text,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists heartbeat_at timestamptz,
  add column if not exists max_attempts integer not null default 3,
  add column if not exists available_at timestamptz;

alter table research_claims
  add column if not exists supporting_evidence jsonb not null default '[]'::jsonb;

alter table research_sources
  add column if not exists canonical_url text,
  add column if not exists domain text,
  add column if not exists publication_date_valid boolean not null default false,
  add column if not exists authority_signals jsonb not null default '{}'::jsonb;

create index if not exists research_jobs_lease_idx
  on research_jobs(status, lease_expires_at)
  where status = 'running';

-- Atomically claim one queued job across all API instances.
create or replace function claim_research_job(p_worker_id text, p_lease_seconds integer default 900)
returns setof research_jobs
language plpgsql
security definer
set search_path = public
as $$
declare claimed_id uuid;
begin
  select id into claimed_id
  from research_jobs
  where status = 'queued' and cancel_requested = false and (available_at is null or available_at <= now())
  order by created_at asc
  limit 1 for update skip locked;

  if claimed_id is null then return; end if;

  return query
  update research_jobs
  set status = 'running', stage = 'understanding', progress = 5,
      attempts = attempts + 1, lease_owner = p_worker_id,
      lease_expires_at = now() + make_interval(secs => greatest(60, least(p_lease_seconds, 3600))),
      heartbeat_at = now(), available_at = null, updated_at = now()
  where id = claimed_id and status = 'queued'
  returning *;
end;
$$;

create or replace function recover_expired_research_jobs()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare changed integer;
begin
  update research_jobs
  set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
      stage = case when attempts >= max_attempts then 'failed' else 'queued' end,
      progress = case when attempts >= max_attempts then progress else 0 end,
      error = case when attempts >= max_attempts then 'The research worker stopped repeatedly. Please retry this project.' else 'Worker lease expired; safely returned to the queue.' end,
      lease_owner = null, lease_expires_at = null, heartbeat_at = null, updated_at = now()
  where status = 'running' and (lease_expires_at is null or lease_expires_at < now());
  get diagnostics changed = row_count;
  update research_projects p
  set status = j.status, stage = j.stage, progress = j.progress, error = j.error, updated_at = now()
  from research_jobs j
  where j.project_id = p.id and j.status in ('queued','failed') and j.error is not null and p.status = 'running';
  return changed;
end;
$$;

revoke all on function claim_research_job(text, integer) from public, anon, authenticated;
revoke all on function recover_expired_research_jobs() from public, anon, authenticated;
grant execute on function claim_research_job(text, integer) to service_role;
grant execute on function recover_expired_research_jobs() to service_role;

-- Finalise the job and project together, only while this worker still owns the lease.
create or replace function complete_research_job(
  p_job_id uuid,
  p_project_id uuid,
  p_worker_id text,
  p_document_id uuid,
  p_completed_at timestamptz,
  p_provider text,
  p_model text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare changed integer;
begin
  update research_jobs
  set status = 'completed', stage = 'completed', progress = 100,
      provider = p_provider, model = p_model,
      lease_owner = null, lease_expires_at = null,
      heartbeat_at = p_completed_at, updated_at = p_completed_at
  where id = p_job_id and project_id = p_project_id
    and status = 'running' and lease_owner = p_worker_id;
  get diagnostics changed = row_count;
  if changed = 0 then return false; end if;

  update research_projects
  set document_id = p_document_id, status = 'completed', stage = 'completed',
      progress = 100, completed_at = p_completed_at,
      updated_at = p_completed_at, error = null
  where id = p_project_id;
  return true;
end;
$$;

revoke all on function complete_research_job(uuid, uuid, text, uuid, timestamptz, text, text) from public, anon, authenticated;
grant execute on function complete_research_job(uuid, uuid, text, uuid, timestamptz, text, text) to service_role;
