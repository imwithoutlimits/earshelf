-- Scripture journeys: the human editorial path (spec §3.5). The package ships draft journeys; edited and
-- approved versions live here. Users only ever see rows with status 'published' (served by the API), and a
-- journey is never auto-published: an admin person must approve it, with their name recorded as reviewer.
create table journey_drafts (
  id text primary key,
  product text not null default 'tapestry' check (product = 'tapestry'),
  definition jsonb not null,
  status text not null default 'draft' check (status in ('draft','review','published','retired')),
  updated_by text,
  reviewed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index journey_drafts_one_row on journey_drafts (id, product);
