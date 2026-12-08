-- ============================================================
-- CampusShare: Listing & Request Notification Preferences + Recipient RPC
--
-- 1. Extends public.notification_preferences with:
--      - listing_notifications (boolean, default true)
--      - request_notifications (boolean, default true)
-- 2. Adds get_eligible_post_push_tokens() SECURITY DEFINER RPC
--    so notify-post-created filters opt-outs, hostel visibility,
--    and bidirectional blocks in a single indexed database query.
-- ============================================================

-- 1. Add separate listing & request notification toggles
alter table public.notification_preferences
  add column if not exists listing_notifications boolean not null default true,
  add column if not exists request_notifications boolean not null default true;

-- 2. Single-query recipient resolution for post notifications
create or replace function public.get_eligible_post_push_tokens(
  p_author_id uuid,
  p_post_kind text,
  p_visibility_hostels text[] default '{}'::text[]
)
returns table (
  expo_push_token text,
  user_id uuid
)
language sql
security definer
set search_path = public
stable
as $$
  select
    pt.expo_push_token,
    pt.user_id
  from public.push_tokens pt
  join public.profiles prof
    on prof.id = pt.user_id
  left join public.notification_preferences np
    on np.user_id = pt.user_id
  where pt.user_id <> p_author_id
    and (
      (p_post_kind = 'listing' and coalesce(np.listing_notifications, true) = true)
      or
      (p_post_kind = 'request' and coalesce(np.request_notifications, true) = true)
    )
    and (
      coalesce(array_length(p_visibility_hostels, 1), 0) = 0
      or prof.hostel = any(p_visibility_hostels)
    )
    and not exists (
      select 1
      from public.blocks b
      where (b.blocker_id = p_author_id and b.blocked_id = pt.user_id)
         or (b.blocker_id = pt.user_id and b.blocked_id = p_author_id)
    );
$$;

revoke all on function public.get_eligible_post_push_tokens(uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.get_eligible_post_push_tokens(uuid, text, text[]) to service_role;
