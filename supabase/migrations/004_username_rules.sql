-- Run after 003_friends.sql in the Supabase SQL Editor.
-- Instagram-style handle format for new/updated profiles; existing legacy rows stay readable.
alter table public.profiles drop constraint if exists profiles_username_format;
alter table public.profiles add constraint profiles_username_format check (
  char_length(username) between 1 and 30
  and username ~ '^[A-Za-z0-9._]+$'
  and username !~ '^\.'
  and username !~ '\.$'
  and position('..' in username) = 0
) not valid;

-- Case-insensitive uniqueness for handles.
create unique index if not exists profiles_username_lower_key on public.profiles (lower(username));

notify pgrst, 'reload schema';
