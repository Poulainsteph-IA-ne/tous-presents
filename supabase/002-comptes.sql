-- Tous Présents : mise à jour n° 2 — comptes utilisateurs
-- À exécuter APRÈS schema.sql (Supabase > SQL Editor > New query > Run).
-- Effets :
--   * créer un sondage exige d'être connecté ;
--   * seul le compte qui a créé un sondage peut l'administrer ;
--   * voter reste possible sans compte, depuis le lien du sondage.
-- Le script peut être relancé sans risque.

alter table public.polls add column if not exists owner_id uuid references auth.users(id) on delete set null;
create index if not exists polls_owner_id_idx on public.polls(owner_id);

-- Droit d'administration : le propriétaire connecté.
-- (Les anciens sondages créés avant les comptes, sans propriétaire, restent gérables avec leur lien d'administration.)
create or replace function public.tp_can_admin(p_id text, p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.polls
    where id = p_id
      and ((owner_id is not null and owner_id = auth.uid())
        or (owner_id is null and coalesce(p_token, '') <> '' and admin_token = p_token)));
$$;

create or replace function public.create_poll(
  p_title text, p_description text, p_author text, p_options jsonb, p_settings jsonb
) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id text;
  v_token text := encode(gen_random_bytes(16), 'hex');
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Connectez-vous pour créer un sondage'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Le titre est obligatoire'; end if;
  if jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) not between 1 and 300
     or pg_column_size(p_options) > 200000 then
    raise exception 'Options invalides';
  end if;
  if jsonb_typeof(coalesce(p_settings, '{}'::jsonb)) <> 'object' then raise exception 'Paramètres invalides'; end if;
  if (select count(*) from public.polls where owner_id = v_uid and created_at > now() - interval '1 day') >= 100 then
    raise exception 'Trop de sondages créés aujourd''hui';
  end if;
  loop
    v_id := encode(gen_random_bytes(5), 'hex');
    exit when not exists (select 1 from public.polls where id = v_id);
  end loop;
  insert into public.polls(id, admin_token, owner_id, title, description, author, options, settings)
  values (v_id, v_token, v_uid, trim(p_title), coalesce(p_description, ''), coalesce(trim(p_author), ''), p_options, coalesce(p_settings, '{}'::jsonb));
  return json_build_object('id', v_id);
end $$;

create or replace function public.tp_vote_access(p_vote_id uuid, p_token text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_vote public.votes;
  v_poll public.polls;
begin
  select * into v_vote from public.votes where id = p_vote_id;
  if not found then return false; end if;
  if public.tp_can_admin(v_vote.poll_id, p_token) then return true; end if;
  if coalesce(p_token, '') = '' then return false; end if;
  select * into v_poll from public.polls where id = v_vote.poll_id;
  return v_vote.edit_token = p_token and not public.tp_is_closed(v_poll);
end $$;

create or replace function public.admin_check(p_id text, p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.tp_can_admin(p_id, p_token);
$$;

create or replace function public.admin_update_poll(
  p_id text, p_token text, p_title text, p_description text, p_settings jsonb, p_closed boolean
) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.tp_can_admin(p_id, p_token) then raise exception 'Seul le créateur du sondage peut l''administrer'; end if;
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
  if not public.tp_can_admin(p_id, p_token) then raise exception 'Seul le créateur du sondage peut le supprimer'; end if;
  delete from public.polls where id = p_id;
  return true;
end $$;

create or replace function public.list_my_polls() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object(
           'id', p.id, 'title', p.title, 'created_at', p.created_at, 'closed', public.tp_is_closed(p),
           'votes', (select count(*) from public.votes v where v.poll_id = p.id))
         order by p.created_at desc), '[]'::json)
  from public.polls p
  where auth.uid() is not null and p.owner_id = auth.uid();
$$;

-- Droits : la création et « mes sondages » sont réservés aux comptes connectés
revoke execute on function public.tp_can_admin(text, text) from public, anon, authenticated;
revoke execute on function public.create_poll(text, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.create_poll(text, text, text, jsonb, jsonb) to authenticated;
revoke execute on function public.list_my_polls() from public, anon;
grant execute on function public.list_my_polls() to authenticated;
-- Vote sans compte : inchangé
grant execute on function public.get_poll(text) to anon, authenticated;
grant execute on function public.add_vote(text, text, jsonb, text) to anon, authenticated;
grant execute on function public.update_vote(uuid, text, text, jsonb, text) to anon, authenticated;
grant execute on function public.delete_vote(uuid, text) to anon, authenticated;
grant execute on function public.admin_check(text, text) to anon, authenticated;
grant execute on function public.admin_update_poll(text, text, text, text, jsonb, boolean) to anon, authenticated;
grant execute on function public.admin_delete_poll(text, text) to anon, authenticated;
