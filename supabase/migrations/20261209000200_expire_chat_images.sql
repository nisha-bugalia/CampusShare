-- ============================================================
-- CampusShare: Chat Image Expiration (14-day retention)
--
-- 1. Adds image_expired boolean (default false) to public.messages
-- 2. Updates chk_message_text_or_image so clearing image_url on
--    expired image-only messages remains valid when image_expired = true
-- 3. Adds partial index for fast daily cleanup queries
-- ============================================================

alter table public.messages
  add column if not exists image_expired boolean not null default false;

alter table public.messages
  drop constraint if exists chk_message_text_or_image;

alter table public.messages
  add constraint chk_message_text_or_image
  check (
    char_length(trim(coalesce(message, ''))) > 0
    or (image_url is not null and char_length(trim(image_url)) > 0)
    or image_expired = true
  );

create index if not exists idx_messages_expirable_images
  on public.messages (created_at asc)
  where image_url is not null and image_expired = false;
