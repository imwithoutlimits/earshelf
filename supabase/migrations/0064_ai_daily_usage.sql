-- Durable daily AI usage counters (spec §2.1). The in-memory per-process counters reset on API restart; this table
-- makes the daily request/spend safeguards survive restarts. One row per provider per UTC day, incremented by the
-- API through an RPC so several API instances add up instead of overwriting each other.
create table if not exists ai_daily_usage (
  provider text not null,
  usage_day date not null,
  requests integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  estimated_usd numeric(12, 4) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (provider, usage_day)
);

create or replace function bump_ai_daily_usage(p_provider text, p_usage_day date, p_requests integer, p_input_tokens bigint, p_output_tokens bigint, p_estimated_usd numeric)
returns void language sql as $$
  insert into ai_daily_usage (provider, usage_day, requests, input_tokens, output_tokens, estimated_usd)
  values (p_provider, p_usage_day, greatest(p_requests, 0), greatest(p_input_tokens, 0), greatest(p_output_tokens, 0), greatest(p_estimated_usd, 0))
  on conflict (provider, usage_day) do update
    set requests = ai_daily_usage.requests + excluded.requests,
        input_tokens = ai_daily_usage.input_tokens + excluded.input_tokens,
        output_tokens = ai_daily_usage.output_tokens + excluded.output_tokens,
        estimated_usd = ai_daily_usage.estimated_usd + excluded.estimated_usd,
        updated_at = now();
$$;

revoke all on function bump_ai_daily_usage(text, date, integer, bigint, bigint, numeric) from public, anon, authenticated;
grant execute on function bump_ai_daily_usage(text, date, integer, bigint, bigint, numeric) to service_role;

alter table ai_daily_usage enable row level security;
