-- Tous Présents : schéma Supabase
-- À coller une seule fois dans Supabase > SQL Editor > New query, puis « Run ».
-- Les tables ne sont pas accessibles directement : tout passe par les fonctions ci-dessous,
-- qui vérifient le jeton d'administration ou le jeton de modification d'un vote.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.polls (
  id          text primary key,
  admin_token text not null,
  title       text not null check (char_length(title) between 1 and 200),
  description text not null default '' check (char_length(description) <= 5000),
  author      text not null default '' check (char_length(author) <= 80),
  options     jsonb not null,
  settings    jsonb not null default '{}'::jsonb,
  closed      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.votes (
  id         uuid primary key default gen_random_uuid(),
  poll_id    text not null references public.polls(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 80),
  choices    jsonb not null default '{}'::jsonb,
  comment    text not null default '' check (char_length(comment) <= 1000),
  edit_token text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists votes_poll_id_idx on public.votes(poll_id);

alter table public.polls enable row level security;
alter table public.votes enable row level security;
revoke all on table public.polls from anon, authenticated;
revoke all on table public.votes from anon, authenticated;

-- Sondage clos manuellement ou date limite dépassée
create or replace function public.tp_is_closed(p public.polls) returns boolean
language sql stable set search_path = public as $$
  select p.closed or coalesce(nullif(p.settings->>'deadline', '')::date < current_date, false);
$$;

create or replace function public.tp_check_choices(p_choices jsonb) returns void
language plpgsql set search_path = public as $$
begin
  if p_choices is null or jsonb_typeof(p_choices) <> 'object' or pg_column_size(p_choices) > 30000 then
    raise exception 'Choix invalides';
  end if;
end $$;

create or replace function public.create_poll(
  p_title text, p_description text, p_author text, p_options jsonb, p_settings jsonb
) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id text;
  v_token text := encode(gen_random_bytes(16), 'hex');
begin
  if coalesce(trim(p_title), '') = '' then raise exception 'Le titre est obligatoire'; end if;
  if jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) not between 1 and 300
     or pg_column_size(p_options) > 200000 then
    raise exception 'Options invalides';
  end if;
  if jsonb_typeof(coalesce(p_settings, '{}'::jsonb)) <> 'object' then raise exception 'Paramètres invalides'; end if;
  loop
    v_id := encode(gen_random_bytes(5), 'hex');
    exit when not exists (select 1 from public.polls where id = v_id);
  end loop;
  insert into public.polls(id, admin_token, title, description, author, options, settings)
  values (v_id, v_token, trim(p_title), coalesce(p_description, ''), coalesce(trim(p_author), ''), p_options, coalesce(p_settings, '{}'::jsonb));
  return json_build_object('id', v_id, 'admin_token', v_token);
end $$;

create or replace function public.get_poll(p_id text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'id', p.id, 'title', p.title, 'description', p.description, 'author', p.author,
    'options', p.options, 'settings', p.settings, 'closed', p.closed, 'created_at', p.created_at,
    'votes', coalesce((
      select json_agg(json_build_object('id', v.id, 'name', v.name, 'choices', v.choices,
                                        'comment', v.comment, 'created_at', v.created_at) order by v.created_at)
      from public.votes v where v.poll_id = p.id), '[]'::json))
  from public.polls p where p.id = p_id;
$$;

create or replace function public.add_vote(p_poll_id text, p_name text, p_choices jsonb, p_comment text default '')
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_poll public.polls;
  v_id uuid;
  v_token text := encode(gen_random_bytes(16), 'hex');
begin
  select * into v_poll from public.polls where id = p_poll_id;
  if not found then raise exception 'Sondage introuvable'; end if;
  if public.tp_is_closed(v_poll) then raise exception 'Ce sondage est clos'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Indiquez votre nom'; end if;
  perform public.tp_check_choices(p_choices);
  if (select count(*) from public.votes where poll_id = p_poll_id) >= 1000 then
    raise exception 'Nombre maximal de participants atteint';
  end if;
  insert into public.votes(poll_id, name, choices, comment, edit_token)
  values (p_poll_id, trim(p_name), p_choices, coalesce(p_comment, ''), v_token)
  returning id into v_id;
  return json_build_object('id', v_id, 'edit_token', v_token);
end $$;

-- Autorisé avec le jeton du vote (si le sondage est ouvert) ou avec le jeton d'administration
create or replace function public.tp_vote_access(p_vote_id uuid, p_token text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_vote public.votes;
  v_poll public.polls;
begin
  select * into v_vote from public.votes where id = p_vote_id;
  if not found or coalesce(p_token, '') = '' then return false; end if;
  select * into v_poll from public.polls where id = v_vote.poll_id;
  return v_poll.admin_token = p_token
      or (v_vote.edit_token = p_token and not public.tp_is_closed(v_poll));
end $$;

create or replace function public.update_vote(p_vote_id uuid, p_token text, p_name text, p_choices jsonb, p_comment text default '')
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.tp_vote_access(p_vote_id, p_token) then raise exception 'Modification non autorisée'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Indiquez votre nom'; end if;
  perform public.tp_check_choices(p_choices);
  update public.votes set name = trim(p_name), choices = p_choices, comment = coalesce(p_comment, ''), updated_at = now()
  where id = p_vote_id;
  return true;
end $$;

create or replace function public.delete_vote(p_vote_id uuid, p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.tp_vote_access(p_vote_id, p_token) then raise exception 'Suppression non autorisée'; end if;
  delete from public.votes where id = p_vote_id;
  return true;
end $$;

create or replace function public.admin_check(p_id text, p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.polls where id = p_id and admin_token = p_token);
$$;

create or replace function public.admin_update_poll(
  p_id text, p_token text, p_title text, p_description text, p_settings jsonb, p_closed boolean
) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_check(p_id, p_token) then raise exception 'Accès administrateur refusé'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Le titre est obligatoire'; end if;
  update public.polls
     set title = trim(p_title), description = coalesce(p_description, ''),
         settings = coalesce(p_settings, settings), closed = coalesce(p_closed, closed), updated_at = now()
   where id = p_id;
  return true;
end $$;

create or replace function public.admin_delete_poll(p_id text, p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_check(p_id, p_token) then raise exception 'Accès administrateur refusé'; end if;
  delete from public.polls where id = p_id;
  return true;
end $$;

-- Seules les fonctions publiques sont exposées au navigateur
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.create_poll(text, text, text, jsonb, jsonb) to anon, authenticated;
grant execute on function public.get_poll(text) to anon, authenticated;
grant execute on function public.add_vote(text, text, jsonb, text) to anon, authenticated;
grant execute on function public.update_vote(uuid, text, text, jsonb, text) to anon, authenticated;
grant execute on function public.delete_vote(uuid, text) to anon, authenticated;
grant execute on function public.admin_check(text, text) to anon, authenticated;
grant execute on function public.admin_update_poll(text, text, text, text, jsonb, boolean) to anon, authenticated;
grant execute on function public.admin_delete_poll(text, text) to anon, authenticated;
