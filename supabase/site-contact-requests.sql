-- SONAR — Demandes de contact du site
-- À exécuter dans Supabase : SQL Editor → New query → Run.

create table if not exists public.site_contact_requests (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('site', 'article', 'technical', 'application')),
  subject text not null check (char_length(subject) between 1 and 180),
  body text not null check (char_length(body) between 1 and 8000),
  article_reference text,
  portfolio_url text,
  contact_name text not null check (char_length(contact_name) between 1 and 120),
  contact_email text not null check (char_length(contact_email) between 3 and 254),
  contact_phone text,
  account_id uuid references public.accounts (id) on delete set null,
  attachments jsonb not null default '[]'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  admin_note text,
  response_by text,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.site_contact_requests
  add column if not exists admin_note text;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'site_contact_requests'
      and column_name = 'response_body'
  ) then
    execute '
      update public.site_contact_requests
      set admin_note = response_body
      where admin_note is null and response_body is not null
    ';
  end if;
end;
$$;

alter table public.site_contact_requests
  drop column if exists response_body,
  drop column if exists response_decision,
  drop column if exists response_email_status,
  drop column if exists response_started_at;

create index if not exists site_contact_requests_created_at_idx
  on public.site_contact_requests (created_at desc);
create index if not exists site_contact_requests_category_status_idx
  on public.site_contact_requests (category, status, created_at desc);
create index if not exists site_contact_requests_responded_at_idx
  on public.site_contact_requests (responded_at)
  where status in ('accepted', 'declined');

alter table public.site_contact_requests enable row level security;
revoke all on public.site_contact_requests from public, anon, authenticated;
grant all on public.site_contact_requests to service_role;

create table if not exists public.site_contact_rate_limits (
  subject_hash text primary key check (subject_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null default now(),
  attempts integer not null default 1 check (attempts > 0)
);

alter table public.site_contact_rate_limits enable row level security;
revoke all on public.site_contact_rate_limits from public, anon, authenticated;
grant all on public.site_contact_rate_limits to service_role;

create or replace function public.consume_site_contact_rate_limit(
  p_subject_hash text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  attempts_now integer;
begin
  if p_subject_hash !~ '^[0-9a-f]{64}$' or p_limit < 1 or p_window_seconds < 1 then
    raise exception 'Paramètres de limitation invalides.';
  end if;

  insert into public.site_contact_rate_limits as rate_limit (
    subject_hash, window_started_at, attempts
  ) values (
    p_subject_hash, now(), 1
  )
  on conflict (subject_hash) do update
  set window_started_at = case
        when rate_limit.window_started_at <= now() - make_interval(secs => p_window_seconds)
          then now()
        else rate_limit.window_started_at
      end,
      attempts = case
        when rate_limit.window_started_at <= now() - make_interval(secs => p_window_seconds)
          then 1
        else rate_limit.attempts + 1
      end
  returning attempts into attempts_now;

  return attempts_now <= p_limit;
end;
$$;

revoke all on function public.consume_site_contact_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_site_contact_rate_limit(text, integer, integer)
  to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'site-contact-requests',
  'site-contact-requests',
  false,
  10485760,
  array[
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.oasis.opendocument.text'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists site_contact_requests_storage_private on storage.objects;
create policy site_contact_requests_storage_private
  on storage.objects
  as restrictive
  for all
  to anon, authenticated
  using (bucket_id <> 'site-contact-requests')
  with check (bucket_id <> 'site-contact-requests');
