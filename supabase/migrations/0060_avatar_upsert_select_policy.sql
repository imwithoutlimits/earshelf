-- Supabase Storage upsert performs an object lookup before replacing the file.
-- The owner therefore needs SELECT in addition to the existing INSERT/UPDATE policies.
-- Keep avatar objects private to their owner at the object-policy layer; the bucket is
-- public only so the profile image URL can be rendered without a signed URL.

drop policy if exists own_avatar_read on storage.objects;
create policy own_avatar_read on storage.objects
for select to authenticated
using (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Reassert the owner-only write policies idempotently so this migration repairs
-- installations where the earlier avatar migration was only partially applied.
drop policy if exists own_avatar_upload on storage.objects;
create policy own_avatar_upload on storage.objects
for insert to authenticated
with check (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists own_avatar_update on storage.objects;
create policy own_avatar_update on storage.objects
for update to authenticated
using (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists own_avatar_delete on storage.objects;
create policy own_avatar_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do update set public = excluded.public;
