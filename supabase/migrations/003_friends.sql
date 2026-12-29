-- Run after 002_accounts_matchmaking.sql in the Supabase SQL Editor.
-- Username lookup needs every signed-in user to read public profiles.
drop policy if exists "profiles_select_all" on public.profiles;
create policy "profiles_select_all" on public.profiles for select using (true);

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted')),
  created_at timestamptz not null default now(),
  unique(requester_id, addressee_id)
);
alter table public.friendships enable row level security;
drop policy if exists "friendships_select_own" on public.friendships;
create policy "friendships_select_own" on public.friendships for select
  using (auth.uid() = requester_id or auth.uid() = addressee_id);
drop policy if exists "friendships_insert_own" on public.friendships;
create policy "friendships_insert_own" on public.friendships for insert
  with check (auth.uid() = requester_id);
drop policy if exists "friendships_update_own" on public.friendships;
create policy "friendships_update_own" on public.friendships for update
  using (auth.uid() = addressee_id or auth.uid() = requester_id);
drop policy if exists "friendships_delete_own" on public.friendships;
create policy "friendships_delete_own" on public.friendships for delete
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

notify pgrst, 'reload schema';
