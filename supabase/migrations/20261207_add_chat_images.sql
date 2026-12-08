-- ============================================================
-- CampusShare: Chat Images (messages.image_url + chat-images bucket)
--
-- Features:
--   1. Adds nullable image_url column to public.messages
--   2. Allows empty message text when image_url is provided
--   3. Creates public 'chat-images' bucket (immutable UUID filenames +
--      1-year Cache-Control + expo-image disk caching to minimize egress)
--   4. Configures Storage RLS policies scoped to {user_id}/*
-- ============================================================

-- 1. Add image_url column to public.messages
alter table public.messages
  add column if not exists image_url text;

-- 2. Replace non-empty message check so image-only messages are valid
do $$
declare
  v_constraint_name text;
begin
  for v_constraint_name in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'messages'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%message%'
  loop
    execute format('alter table public.messages drop constraint if exists %I', v_constraint_name);
  end loop;
end $$;

alter table public.messages
  alter column message set default '';

alter table public.messages
  add constraint chk_message_text_or_image
  check (
    char_length(trim(coalesce(message, ''))) > 0
    or (image_url is not null and char_length(trim(image_url)) > 0)
  );

-- 3. Create 'chat-images' bucket (2 MB cap — client compresses to ~60-150 KB JPEG)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-images',
  'chat-images',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do update set
  public = true,
  file_size_limit = 2097152,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

-- 4. Storage RLS Policies for 'chat-images'

drop policy if exists "chat_images_public_read" on storage.objects;
create policy "chat_images_public_read"
  on storage.objects
  for select
  to public
  using (bucket_id = 'chat-images');

drop policy if exists "chat_images_auth_insert" on storage.objects;
create policy "chat_images_auth_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'chat-images'
    and (auth.uid())::text = (storage.foldername(name))[1]
  );

drop policy if exists "chat_images_auth_update" on storage.objects;
create policy "chat_images_auth_update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'chat-images'
    and (auth.uid())::text = (storage.foldername(name))[1]
  )
  with check (
    bucket_id = 'chat-images'
    and (auth.uid())::text = (storage.foldername(name))[1]
  );

drop policy if exists "chat_images_auth_delete" on storage.objects;
create policy "chat_images_auth_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'chat-images'
    and (auth.uid())::text = (storage.foldername(name))[1]
  );
