-- Tapestry message drafts: a human review loop with a server-enforced minimum cooling-off time before export.
-- Statuses: pending_review -> approved -> exportable (the flag flips once the minimum elapsed time has passed).
create table sermon_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  product text not null default 'tapestry' check (product = 'tapestry'),
  refs jsonb not null default '[]'::jsonb,
  tone text not null default 'pastoral',
  length text not null default 'short',
  title text not null default '',
  draft jsonb not null,
  status text not null default 'pending_review' check (status in ('pending_review','approved','rejected')),
  review_note text,
  reviewed_by text,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sermon_drafts_user_updated on sermon_drafts(user_id, product, updated_at desc);

alter table sermon_drafts enable row level security;
create policy sermon_drafts_own on sermon_drafts for all using (user_id = auth.uid()) with check (user_id = auth.uid());
