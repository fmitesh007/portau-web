-- Run once in the Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  state jsonb not null,
  created_at timestamptz default now()
);

-- Realtime: full row identity is needed so UPDATE payloads include the whole state.
alter table public.rooms replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;
end $$;

-- Demo-friendly policies: anyone with a room code can read/play.
-- Tighten these with auth before going public.
alter table public.rooms enable row level security;

drop policy if exists "rooms_read" on public.rooms;
create policy "rooms_read" on public.rooms for select using (true);

drop policy if exists "rooms_insert" on public.rooms;
create policy "rooms_insert" on public.rooms for insert with check (true);

drop policy if exists "rooms_update" on public.rooms;
create policy "rooms_update" on public.rooms for update using (true) with check (true);

drop policy if exists "rooms_delete" on public.rooms;
create policy "rooms_delete" on public.rooms for delete using (true);
