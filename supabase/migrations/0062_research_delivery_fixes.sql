-- Research Workstation delivery fixes (Postgres mirror of the D1 bridge changes).
-- 1) reserve_research_provider_budget: the first reservation of a day must also
--    respect the daily limit (previously a limit of 0/1 still allowed it).
-- 2) complete_research_job: do not complete a job whose cancellation was requested.
-- 3) refund_usage: give back consumed units when a research job terminally fails.

create or replace function reserve_research_provider_budget(p_provider text, p_usage_day date, p_units integer, p_daily_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare reserved integer;
begin
  if p_provider not in ('tavily','brave') or p_units < 1 then return false; end if;
  insert into research_provider_usage(provider, usage_day, units)
  select p_provider, p_usage_day, p_units
  where p_daily_limit < 0 or p_units <= p_daily_limit
  on conflict(provider, usage_day) do update
    set units = research_provider_usage.units + excluded.units, updated_at = now()
    where p_daily_limit < 0 or research_provider_usage.units + excluded.units <= p_daily_limit
  returning units into reserved;
  return found;
end;
$$;
revoke all on function reserve_research_provider_budget(text,date,integer,integer) from public, anon, authenticated;
grant execute on function reserve_research_provider_budget(text,date,integer,integer) to service_role;

-- Idempotency ledger: one row per refund_key so replaying a refund never double-credits.
create table if not exists usage_refunds (
  refund_key text primary key,
  user_id uuid,
  product text,
  metric text,
  amount numeric,
  period_start date,
  created_at timestamptz not null default now()
);

drop function if exists refund_usage(uuid,text,text,numeric,boolean);
create or replace function refund_usage(p_user uuid, p_product text, p_metric text, p_amount numeric, p_daily boolean default false, p_period_start date default null, p_refund_key text default null)
returns table(total_used numeric)
language plpgsql
security definer
set search_path = public
as $$
declare period date;
begin
  if p_amount is null or p_amount <= 0 then return; end if;
  -- Refund the period the units were consumed in when supplied; current period is legacy fallback.
  period := coalesce(p_period_start, case when p_daily then current_date else date_trunc('month', current_date)::date end);
  if p_refund_key is not null and length(p_refund_key) > 0 then
    insert into usage_refunds(refund_key, user_id, product, metric, amount, period_start)
    values (p_refund_key, p_user, p_product, p_metric, p_amount, period)
    on conflict (refund_key) do nothing;
    if not found then
      -- Already refunded: report current total without double-crediting.
      select used into total_used from usage_counters
       where user_id = p_user and product = p_product and metric = p_metric and period_start = period;
      if found then return next; end if;
      return;
    end if;
  end if;
  update usage_counters
     set used = greatest(0, used - p_amount)
   where user_id = p_user and product = p_product and metric = p_metric and period_start = period
  returning used into total_used;
  if found then return next; end if;
end;
$$;
revoke all on function refund_usage(uuid,text,text,numeric,boolean,date,text) from public, anon, authenticated;
grant execute on function refund_usage(uuid,text,text,numeric,boolean,date,text) to service_role;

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
