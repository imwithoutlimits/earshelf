-- EarShelf Research: durable projects, execution jobs, source evidence and immutable article revisions.
create table research_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  product text not null default 'earshelf' check (product = 'earshelf'),
  title text not null,
  prompt text not null,
  depth text not null check (depth in ('quick','detailed','comprehensive')),
  scope text not null default '',
  audience text not null default 'General reader',
  freshness text not null default 'As appropriate to the topic',
  instructions text not null default '',
  status text not null default 'queued' check (status in ('queued','running','completed','failed','cancelled')),
  stage text not null default 'queued',
  progress integer not null default 0 check (progress between 0 and 100),
  brief jsonb,
  article jsonb,
  active_revision integer not null default 0,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create index research_projects_user_updated on research_projects(user_id, updated_at desc);

create table research_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references research_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  product text not null default 'earshelf' check (product = 'earshelf'),
  status text not null default 'queued' check (status in ('queued','running','completed','failed','cancelled')),
  stage text not null default 'queued',
  progress integer not null default 0 check (progress between 0 and 100),
  error text,
  cancel_requested boolean not null default false,
  allow_gemini boolean not null default false,
  attempts integer not null default 0,
  provider text,
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index research_jobs_queue on research_jobs(status, created_at) where status = 'queued';
create unique index research_jobs_one_active_per_project on research_jobs(project_id) where status in ('queued','running');
create index research_jobs_user_created on research_jobs(user_id, created_at desc);

create table research_revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references research_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  product text not null default 'earshelf' check (product = 'earshelf'),
  version integer not null check (version > 0),
  article jsonb not null,
  brief jsonb,
  provider text,
  model text,
  prompt_version text not null,
  search_queries jsonb not null default '[]',
  created_at timestamptz not null default now(),
  unique(project_id, version)
);

create table research_sources (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references research_projects(id) on delete cascade,
  revision_id uuid not null references research_revisions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  product text not null default 'earshelf' check (product = 'earshelf'),
  source_id text not null,
  title text not null,
  url text not null,
  published_date text,
  author text,
  publisher text not null default '',
  source_type text not null default 'other' check (source_type in ('peer_reviewed','government','official_statistics','news','expert_commentary','other')),
  evidence_quality text not null default 'limited' check (evidence_quality in ('high','moderate','limited')),
  relevance numeric not null default 0.5 check (relevance between 0 and 1),
  rationale text not null default '',
  excerpt text not null default '',
  content text not null default '',
  independent boolean not null default true,
  duplicate_of text,
  created_at timestamptz not null default now(),
  unique(revision_id, source_id)
);
create index research_sources_project_revision on research_sources(project_id, revision_id);

create table research_claims (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references research_projects(id) on delete cascade,
  revision_id uuid not null references research_revisions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  product text not null default 'earshelf' check (product = 'earshelf'),
  claim_text text not null,
  source_ids jsonb not null default '[]',
  verification_status text not null default 'verified' check (verification_status in ('verified','qualified','rejected','unverified')),
  verification_note text,
  created_at timestamptz not null default now()
);
create index research_claims_revision on research_claims(revision_id);

alter table research_projects enable row level security;
alter table research_jobs enable row level security;
alter table research_revisions enable row level security;
alter table research_sources enable row level security;
alter table research_claims enable row level security;
create policy research_projects_own on research_projects for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy research_jobs_read_own on research_jobs for select using (user_id = auth.uid());
create policy research_revisions_own on research_revisions for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy research_sources_own on research_sources for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy research_claims_own on research_claims for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create trigger research_projects_updated before update on research_projects for each row execute function set_updated_at();
create trigger research_jobs_updated before update on research_jobs for each row execute function set_updated_at();

-- Provider search budgets survive API restarts and are reserved atomically across concurrent workers.
create table research_provider_usage (
  provider text not null check (provider in ('tavily','brave')),
  usage_day date not null,
  units integer not null default 0 check (units >= 0),
  updated_at timestamptz not null default now(),
  primary key(provider, usage_day)
);
alter table research_provider_usage enable row level security;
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
  values (p_provider, p_usage_day, p_units)
  on conflict(provider, usage_day) do update
    set units = research_provider_usage.units + excluded.units, updated_at = now()
    where p_daily_limit < 0 or research_provider_usage.units + excluded.units <= p_daily_limit
  returning units into reserved;
  return found;
end;
$$;
revoke all on function reserve_research_provider_budget(text,date,integer,integer) from public, anon, authenticated;
grant execute on function reserve_research_provider_budget(text,date,integer,integer) to service_role;
