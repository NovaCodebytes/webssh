-- À exécuter dans Supabase (SQL Editor). Chaque utilisateur ne voit que ses serveurs.
create table if not exists public.webssh_servers (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  host text not null,
  port integer not null,
  username text not null,
  auth text not null,
  secret text not null,
  fingerprint text,
  favorite boolean not null default false
);
alter table public.webssh_servers enable row level security;
create policy "webssh_own_rows" on public.webssh_servers for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.webssh_servers from anon;
grant select, insert, update, delete on public.webssh_servers to authenticated;
