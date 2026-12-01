-- Tous Présents : mise à jour n° 6 — réponses liées à la session ou au compte
-- À exécuter APRÈS les scripts précédents (Supabase > SQL Editor > New query > Run).
-- Effets :
--   * une réponse saisie par un utilisateur connecté est rattachée à son compte :
--     il peut la modifier ou la supprimer à tout moment (tant que le sondage est ouvert) ;
--   * un compte connecté ne peut ajouter qu'une seule réponse par sondage (sauf super administrateur) ;
--   * sans compte, seul le jeton de la session en cours permet de modifier sa réponse.
-- Le script peut être relancé sans risque.

create extension if not exists unaccent with schema extensions;

create or replace function public.tp_norm_name(p text) returns text
language sql stable set search_path = public, extensions as $$
  select lower(extensions.unaccent(regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g')));
$$;

alter table public.votes add column if not exists user_id uuid references auth.users(id) on delete set null;
create index if not exists votes_user_id_idx on public.votes(poll_id, user_id);

-- Le super administrateur existe peut-être déjà (script 003) ; sinon, personne ne l'est.
create table if not exists public.tp_super_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.tp_super_admins enable row level security;
revoke all on table public.tp_super_admins from anon, authenticated;
create or replace function public.tp_is_super() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.tp_super_admins where user_id = auth.uid());
$$;

create or replace function public.get_poll(p_id text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'id', p.id, 'title', p.title, 'description', p.description, 'author', p.author,
    'options', p.options, 'settings', p.settings, 'closed', p.closed, 'created_at', p.created_at,
    'votes', coalesce((
      select json_agg(json_build_object('id', v.id, 'name', v.name, 'choices', v.choices,
                                        'comment', v.comment, 'created_at', v.created_at,
                                        'mine', (v.user_id is not null and v.user_id = auth.uid()))
                      order by v.created_at)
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
  v_uid uuid := auth.uid();
begin
  select * into v_poll from public.polls where id = p_poll_id;
  if not found then raise exception 'Sondage introuvable'; end if;
  if public.tp_is_closed(v_poll) then raise exception 'Ce sondage est clos'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Indiquez votre nom'; end if;
  if v_uid is not null and not public.tp_is_super()
     and exists (select 1 from public.votes where poll_id = p_poll_id and user_id = v_uid) then
    raise exception 'Vous avez déjà répondu à ce sondage : modifiez votre réponse existante';
  end if;
  if exists (select 1 from public.votes where poll_id = p_poll_id and public.tp_norm_name(name) = public.tp_norm_name(p_name)) then
    raise exception 'Ce nom a déjà répondu à ce sondage';
  end if;
  perform public.tp_check_choices(p_choices);
  if (select count(*) from public.votes where poll_id = p_poll_id) >= 1000 then
    raise exception 'Nombre maximal de participants atteint';
  end if;
  insert into public.votes(poll_id, name, choices, comment, edit_token, user_id)
  values (p_poll_id, trim(p_name), p_choices, coalesce(p_comment, ''), v_token,
          case when public.tp_is_super() then null else v_uid end)
  returning id into v_id;
  return json_build_object('id', v_id, 'edit_token', v_token);
end $$;

-- Accès à une réponse : administrateur du sondage, auteur connecté, ou jeton de la session (sondage ouvert)
create or replace function public.tp_vote_access(p_vote_id uuid, p_token text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_vote public.votes;
  v_poll public.polls;
begin
  select * into v_vote from public.votes where id = p_vote_id;
  if not found then return false; end if;
  if public.tp_can_admin(v_vote.poll_id, p_token) then return true; end if;
  select * into v_poll from public.polls where id = v_vote.poll_id;
  if public.tp_is_closed(v_poll) then return false; end if;
  if v_vote.user_id is not null and v_vote.user_id = auth.uid() then return true; end if;
  return coalesce(p_token, '') <> '' and v_vote.edit_token = p_token;
end $$;

revoke execute on function public.tp_norm_name(text) from public, anon, authenticated;
revoke execute on function public.tp_is_super() from public, anon, authenticated;
revoke execute on function public.tp_vote_access(uuid, text) from public, anon, authenticated;
grant execute on function public.get_poll(text) to anon, authenticated;
grant execute on function public.add_vote(text, text, jsonb, text) to anon, authenticated;
