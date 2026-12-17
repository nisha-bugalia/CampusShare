-- Allow requests to omit the optional needed_for duration.
alter table public.requests
  alter column needed_for drop not null;
