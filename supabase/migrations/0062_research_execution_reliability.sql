-- Research reliability: preserve stage-level execution provenance, source discovery provider,
-- idempotent claim/source persistence, and cancellation-safe finalization.
alter table research_revisions
  add column if not exists execution jsonb not null default '{}'::jsonb;
alter table research_revisions add column if not exists source_evidence jsonb not null default '[]'::jsonb;

alter table research_sources
  add column if not exists search_provider text;

alter table research_claims
  add column if not exists claim_index integer;

with numbered as (
  select id, row_number() over (partition by revision_id order by created_at, id) - 1 as idx
  from research_claims
)
update research_claims c
set claim_index = numbered.idx
from numbered
where c.id = numbered.id and c.claim_index is null;

alter table research_claims
  alter column claim_index set not null;

create unique index if not exists research_claims_revision_claim_idx
  on research_claims(revision_id, claim_index);


-- Provider budget reservations are durable across API restarts and concurrent workers.
create table if not exists ai_provider_usage (
  provider text not null,
  usage_day date not null,
  requests integer not null default 0 check (requests >= 0),
  reserved_usd numeric(12,6) not null default 0 check (reserved_usd >= 0),
  updated_at timestamptz not null default now(),
  primary key(provider, usage_day)
);

alter table ai_provider_usage enable row level security;

drop function if exists reserve_ai_provider_budget(text,date,numeric,numeric,integer);

create or replace function reserve_ai_provider_budget(
  p_provider text,
  p_usage_day date,
  p_estimated_usd numeric,
  p_daily_limit_usd numeric,
  p_daily_request_limit integer,
  p_global_daily_limit_usd numeric
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  reserved_requests integer;
  current_requests integer;
  current_provider_usd numeric;
  current_global_usd numeric;
begin
  if p_provider is null or length(p_provider) = 0 or p_estimated_usd < 0 then return false; end if;
  -- Serialize reservations for this day so concurrent providers cannot overshoot the global cap.
  perform pg_advisory_xact_lock(hashtext('earshelf-research-ai-budget:' || p_usage_day::text));
  select coalesce(requests, 0), coalesce(reserved_usd, 0) into current_requests, current_provider_usd
  from ai_provider_usage where provider = p_provider and usage_day = p_usage_day;
  current_requests := coalesce(current_requests, 0);
  current_provider_usd := coalesce(current_provider_usd, 0);
  select coalesce(sum(reserved_usd), 0) into current_global_usd from ai_provider_usage where usage_day = p_usage_day;
  if (p_daily_request_limit > 0 and current_requests >= p_daily_request_limit)
    or current_provider_usd + p_estimated_usd > p_daily_limit_usd
    or current_global_usd + p_estimated_usd > p_global_daily_limit_usd then return false; end if;
  insert into ai_provider_usage(provider, usage_day, requests, reserved_usd)
  values (p_provider, p_usage_day, 1, p_estimated_usd)
  on conflict(provider, usage_day) do update
    set requests = ai_provider_usage.requests + 1,
        reserved_usd = ai_provider_usage.reserved_usd + excluded.reserved_usd,
        updated_at = now()
    where (p_daily_request_limit <= 0 or ai_provider_usage.requests < p_daily_request_limit)
      and ai_provider_usage.reserved_usd + excluded.reserved_usd <= p_daily_limit_usd
      and (select coalesce(sum(reserved_usd), 0) from ai_provider_usage where usage_day = p_usage_day) + excluded.reserved_usd <= p_global_daily_limit_usd
  returning requests into reserved_requests;
  return found;
end;
$$;

revoke all on function reserve_ai_provider_budget(text,date,numeric,numeric,integer,numeric) from public, anon, authenticated;
grant execute on function reserve_ai_provider_budget(text,date,numeric,numeric,integer,numeric) to service_role;

-- Completion is the final cancellation boundary. A cancellation request that races with
-- document delivery wins over completion while the worker still owns its lease.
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
declare
  changed integer;
  was_cancelled boolean;
begin
  select cancel_requested into was_cancelled
  from research_jobs
  where id = p_job_id and project_id = p_project_id
    and status = 'running' and lease_owner = p_worker_id
  for update;

  if not found then return false; end if;

  if was_cancelled then
    update research_jobs
    set status = 'cancelled', stage = 'cancelled', error = 'Research cancelled.',
        lease_owner = null, lease_expires_at = null, heartbeat_at = p_completed_at,
        updated_at = p_completed_at
    where id = p_job_id and status = 'running' and lease_owner = p_worker_id;
    update research_projects
    set status = 'cancelled', stage = 'cancelled', error = 'Research cancelled.',
        updated_at = p_completed_at
    where id = p_project_id;
    return false;
  end if;

  update research_jobs
  set status = 'completed', stage = 'completed', progress = 100,
      provider = p_provider, model = p_model,
      lease_owner = null, lease_expires_at = null,
      heartbeat_at = p_completed_at, updated_at = p_completed_at
  where id = p_job_id and project_id = p_project_id
    and status = 'running' and lease_owner = p_worker_id
    and cancel_requested = false;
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
