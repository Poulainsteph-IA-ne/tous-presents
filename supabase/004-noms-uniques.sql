-- Tous Présents : mise à jour n° 4 — un même nom ne peut répondre qu'une fois par sondage
-- À exécuter APRÈS les scripts précédents (Supabase > SQL Editor > New query > Run).
-- Comparaison sans tenir compte des majuscules, des accents ni des espaces en trop.
-- Le script peut être relancé sans risque.

create extension if not exists unaccent with schema extensions;

create or replace function public.tp_norm_name(p text) returns text
language sql stable set search_path = public, extensions as $$
  select lower(extensions.unaccent(regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g')));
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
  if exists (select 1 from public.votes where poll_id = p_poll_id and public.tp_norm_name(name) = public.tp_norm_name(p_name)) then
    raise exception 'Ce nom a déjà répondu à ce sondage';
  end if;
  perform public.tp_check_choices(p_choices);
  if (select count(*) from public.votes where poll_id = p_poll_id) >= 1000 then
    raise exception 'Nombre maximal de participants atteint';
  end if;
  insert into public.votes(poll_id, name, choices, comment, edit_token)
  values (p_poll_id, trim(p_name), p_choices, coalesce(p_comment, ''), v_token)
  returning id into v_id;
  return json_build_object('id', v_id, 'edit_token', v_token);
end $$;

create or replace function public.update_vote(p_vote_id uuid, p_token text, p_name text, p_choices jsonb, p_comment text default '')
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_poll_id text;
begin
  if not public.tp_vote_access(p_vote_id, p_token) then raise exception 'Modification non autorisée'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Indiquez votre nom'; end if;
  select poll_id into v_poll_id from public.votes where id = p_vote_id;
  if exists (select 1 from public.votes where poll_id = v_poll_id and id <> p_vote_id
             and public.tp_norm_name(name) = public.tp_norm_name(p_name)) then
    raise exception 'Ce nom a déjà répondu à ce sondage';
  end if;
  perform public.tp_check_choices(p_choices);
  update public.votes set name = trim(p_name), choices = p_choices, comment = coalesce(p_comment, ''), updated_at = now()
  where id = p_vote_id;
  return true;
end $$;

revoke execute on function public.tp_norm_name(text) from public, anon, authenticated;
grant execute on function public.add_vote(text, text, jsonb, text) to anon, authenticated;
grant execute on function public.update_vote(uuid, text, text, jsonb, text) to anon, authenticated;
