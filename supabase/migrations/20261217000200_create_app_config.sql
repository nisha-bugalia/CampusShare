-- ============================================================
-- CampusShare: Remote App Version & Update Prompt Config
--
-- Single-row table ('android') used on app startup to check
-- whether a newer Play Store release is available or required.
-- ============================================================

create table if not exists public.app_config (
  id                         text        primary key default 'android',
  latest_version_code        integer     not null default 3,
  min_supported_version_code integer     not null default 3,
  update_title               text        not null default 'Update Available',
  update_message             text        not null default 'A new version of CampusShare is available on Google Play with new features and improvements.',
  play_store_url             text        not null default 'https://play.google.com/store/apps/details?id=com.nitcampus.app',
  updated_at                 timestamptz not null default now()
);

alter table public.app_config enable row level security;

grant select on public.app_config to anon, authenticated;
grant all on public.app_config to service_role;

drop policy if exists "app_config: public read" on public.app_config;
create policy "app_config: public read"
  on public.app_config
  for select
  to anon, authenticated
  using (true);

insert into public.app_config (
  id,
  latest_version_code,
  min_supported_version_code
)
values ('android', 3, 3)
on conflict (id) do nothing;
