-- Run once in the Supabase SQL editor. Only the authenticated owner can
-- query their library or read, upload and remove objects in their prefix.
create table public.songs (
    owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
    id uuid not null,
    revision uuid not null,
    created_at timestamptz not null,
    manifest jsonb,
    primary key (owner, id)
);
alter table public.songs enable row level security;
revoke all on public.songs from anon, authenticated;
grant select, insert, update on public.songs to authenticated;
create policy own_songs on public.songs for all to authenticated
    using (owner = (select auth.uid())) with check (owner = (select auth.uid()));

insert into storage.buckets (id, name, public) values ('song-files', 'song-files', false);
create policy own_song_files on storage.objects for all to authenticated
    using (bucket_id = 'song-files' and (storage.foldername(name))[1] = (select auth.uid())::text)
    with check (bucket_id = 'song-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
