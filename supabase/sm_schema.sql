-- sm_schema: Slow March accounts. Paste into the SQL editor of the *slotsdle* Supabase project and run once.
-- That project is shared with Slotsdle and Exam Review, so everything here is prefixed sm_.
--
-- Auth is shared by the whole project: the sm_refuse_personal_info trigger applies to every
-- account in it. Slow March is the only user of Auth today. Another game that wants sign-in
-- has to change these triggers first.
--
-- Supabase Auth insists on an email, so each account gets an internal one that can never
-- receive mail: <username>@players.slowmarch.invalid. The domain must match EMAIL_DOMAIN in
-- site/main.js. The trigger below refuses real emails and phone numbers outright.

begin;

create table public.sm_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z][a-z0-9_]{2,19}$'),
  created_at timestamptz not null default now()
);

alter table public.sm_profiles enable row level security;
revoke all on public.sm_profiles from anon, authenticated;
grant select on public.sm_profiles to authenticated;

create policy "Signed-in players can see usernames"
  on public.sm_profiles for select to authenticated using (true);

create function public.sm_refuse_personal_info() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(new.email, '') !~ '^[a-z][a-z0-9_]{2,19}@players\.slowmarch\.invalid$'
     or coalesce(new.email_change, '') <> ''
     or coalesce(new.phone, '') <> ''
     or coalesce(new.phone_change, '') <> '' then
    raise exception 'Slow March does not store real emails or phone numbers';
  end if;
  return new;
end $$;

create trigger sm_refuse_personal_info
  before insert or update of email, email_change, phone, phone_change on auth.users
  for each row execute function public.sm_refuse_personal_info();

create function public.sm_create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.sm_profiles (id, username) values (new.id, split_part(new.email, '@', 1));
  return new;
end $$;

create trigger sm_create_profile
  after insert on auth.users
  for each row execute function public.sm_create_profile();

-- Lets a player erase their own account. Everything that references it cascades.
create function public.sm_delete_account() returns void
language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;

revoke execute on function public.sm_refuse_personal_info() from public, anon, authenticated;
revoke execute on function public.sm_create_profile() from public, anon, authenticated;
revoke execute on function public.sm_delete_account() from public, anon;
grant execute on function public.sm_delete_account() to authenticated;

commit;
