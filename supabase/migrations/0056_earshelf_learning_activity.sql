-- Canonical, cross-device Earshelf learning days. This is metadata only: no passage,
-- note, card, document title, or generated content is stored here.
alter table activity_days
  add column if not exists learning_active boolean not null default false;

create or replace function record_learning_day(p_user uuid, p_product text, p_day date)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_product is distinct from 'earshelf' then
    raise exception 'Unsupported product';
  end if;
  insert into activity_days (user_id, product, day, seconds, sessions, learning_active)
  values (p_user, 'earshelf', p_day, 0, 0, true)
  on conflict (user_id, product, day)
  do update set learning_active = true;
end;
$$;

revoke all on function record_learning_day(uuid, text, date) from public, anon, authenticated;
grant execute on function record_learning_day(uuid, text, date) to service_role;
