-- À coller dans Supabase : SQL Editor, puis Run.
create table if not exists servers (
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
create table if not exists sessions (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  expires bigint not null
);
-- Personne n'accède aux tables avec la clé publique ; seul le serveur (clé secrète) le peut.
alter table servers enable row level security;
alter table sessions enable row level security;
grant select, insert, update, delete on servers, sessions to service_role;
