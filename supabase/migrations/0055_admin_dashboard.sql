-- 0055: the admin dashboard (team, what people use, outreach log, offers, limits). The owner runs this file BY HAND in the Supabase SQL Editor,
-- BEFORE deploying the API that goes with it. Safe to run twice.
-- None of these tables has a policy for signed-in users, so only the API server (with the secret key) can read or write them.
-- Nothing here grows without limit: admin_daily keeps one number per day, product and feature; admin_user_seen keeps one row per person and app.

-- The team. The first super admin comes from the ADMIN_SUPER_EMAILS setting on the server; they add everyone else from the dashboard's Team page.
create table if not exists admins (
  email text primary key,                                   -- always lower case
  role text not null check (role in ('super_admin', 'admin')),
  added_by text,
  created_at timestamptz not null default now()
);

-- Where each person last used each app from (country, device). One row per person and app, updated as they use it.
create table if not exists admin_user_seen (
  user_id uuid not null references auth.users (id) on delete cascade,
  product text not null check (product in ('earshelf', 'tapestry')),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  country text not null default '',                          -- two letters, or empty when unknown
  country_source text not null default '' check (country_source in ('', 'network', 'timezone')),
  device text not null default '',                           -- mobile, tablet, desktop or other
  os text not null default '',
  browser text not null default '',
  primary key (user_id, product)
);
create index if not exists admin_user_seen_last_idx on admin_user_seen (product, last_seen desc);

-- One counter per day, app and thing counted: kind 'feature' counts uses of a feature, kind 'active' counts people seen that day (key 'users').
create table if not exists admin_daily (
  day date not null,
  product text not null check (product in ('earshelf', 'tapestry')),
  kind text not null check (kind in ('feature', 'active')),
  key text not null,
  n bigint not null default 0,
  primary key (day, product, kind, key)
);

-- Every reminder or offer sent from the dashboard (email or push), and whether it went. Also stops the same reminder going out twice.
create table if not exists admin_outreach (
  id uuid primary key default gen_random_uuid(),
  product text not null check (product in ('earshelf', 'tapestry')),
  user_id uuid references auth.users (id) on delete cascade,
  email text not null,
  kind text not null,                                        -- renewal, trial_ending, win_back, custom
  channel text not null check (channel in ('email', 'push')),
  subject text,
  offer_code text,
  status text not null check (status in ('sent', 'failed', 'skipped', 'not_configured')),
  error text,
  sent_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists admin_outreach_user_idx on admin_outreach (user_id, kind, created_at desc);
create index if not exists admin_outreach_time_idx on admin_outreach (created_at desc);

-- Discount codes you have made in Creem and want to offer. The code itself must exist in Creem; this only remembers it for the reminder.
create table if not exists admin_offers (
  id uuid primary key default gen_random_uuid(),
  product text check (product in ('earshelf', 'tapestry')),  -- empty means both apps
  code text not null,
  percent int check (percent between 1 and 100),
  note text,
  expires_on date,
  active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now()
);

-- Who changed what in the dashboard (team, limits, offers, sends). Kept so a team can see what was done and by whom.
create table if not exists admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor text not null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_time_idx on admin_audit (created_at desc);

-- Limits you want to be warned about (for example how many AI requests or voice minutes a month you can afford).
create table if not exists admin_settings (
  key text primary key,
  value jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table admins enable row level security;
alter table admin_user_seen enable row level security;
alter table admin_daily enable row level security;
alter table admin_outreach enable row level security;
alter table admin_offers enable row level security;
alter table admin_settings enable row level security;
alter table admin_audit enable row level security;

-- How full the database and file storage are, for the Usage page. Only the server can ask.
create or replace function admin_db_size() returns bigint language sql security definer set search_path = public as $$
  select pg_database_size(current_database())
$$;
create or replace function admin_storage_bytes() returns bigint language sql security definer set search_path = public as $$
  select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects
$$;
revoke all on function admin_db_size() from public, anon, authenticated;
revoke all on function admin_storage_bytes() from public, anon, authenticated;
grant execute on function admin_db_size() to service_role;
grant execute on function admin_storage_bytes() to service_role;
