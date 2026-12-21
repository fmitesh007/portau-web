-- Run after 001_rooms.sql in the Supabase SQL Editor.
-- Profiles linked to Supabase Auth users.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  chips integer not null default 100000,
  glyph_id text not null default 'lotus',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
drop policy if exists "profiles_select_all" on public.profiles;
create policy "profiles_select_all" on public.profiles for select using (true);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id);

-- Quick-match queue.
create table if not exists public.matchmaking_queue (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles(id) on delete cascade,
  username text not null,
  room_code text not null,
  game_mode text not null default 'standard',
  bet integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.matchmaking_queue add column if not exists bet integer not null default 0;

alter table public.matchmaking_queue enable row level security;
drop policy if exists "queue_all_demo" on public.matchmaking_queue;
create policy "queue_all_demo" on public.matchmaking_queue for all using (true) with check (true);

-- Realtime for account and matchmaking state.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'matchmaking_queue'
  ) then
    alter publication supabase_realtime add table public.matchmaking_queue;
  end if;
end $$;

alter table public.rooms replica identity full;
alter table public.rooms add column if not exists is_public boolean not null default false;
alter table public.rooms add column if not exists game_mode text generated always as (state->>'gameMode') stored;
alter table public.rooms add column if not exists room_status text generated always as (state->>'status') stored;
alter table public.rooms add column if not exists stake integer generated always as (coalesce((state->>'bet')::int, 0)) stored;
drop index if exists rooms_public_lookup;
create index rooms_public_lookup on public.rooms (is_public, game_mode, room_status, stake);

drop policy if exists "rooms_delete" on public.rooms;
create policy "rooms_delete" on public.rooms for delete using (true);

-- Public read so avatars render for every player.
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do update set public = true;

drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read" on storage.objects
  for select using (bucket_id = 'avatars');
drop policy if exists "avatars_insert_own" on storage.objects;
create policy "avatars_insert_own" on storage.objects
  for insert with check (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);
drop policy if exists "avatars_update_own" on storage.objects;
create policy "avatars_update_own" on storage.objects
  for update using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);
