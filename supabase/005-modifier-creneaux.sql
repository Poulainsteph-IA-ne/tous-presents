-- Tous Présents : mise à jour n° 5 — modification des créneaux par l'administrateur
-- À exécuter APRÈS les scripts précédents (Supabase > SQL Editor > New query > Run).
-- Tant que personne n'a répondu, tous les créneaux peuvent être modifiés.
-- Dès qu'une réponse existe, les créneaux existants sont verrouillés : on peut seulement en ajouter.
-- Le script peut être relancé sans risque.

create or replace function public.admin_set_options(p_id text, p_token text, p_options jsonb, p_settings jsonb)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_poll public.polls;
begin
  if not public.tp_can_admin(p_id, p_token) then raise exception 'Seul le créateur du sondage peut l''administrer'; end if;
  select * into v_poll from public.polls where id = p_id for update;
  if jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) not between 1 and 300
     or pg_column_size(p_options) > 200000 then
    raise exception 'Options invalides';
  end if;
  if (select count(distinct o->>'id') from jsonb_array_elements(p_options) o) <> jsonb_array_length(p_options)
     or exists (select 1 from jsonb_array_elements(p_options) o where coalesce(o->>'id', '') = '') then
    raise exception 'Identifiants d''options invalides';
  end if;
  if jsonb_typeof(coalesce(p_settings, '{}'::jsonb)) <> 'object' then raise exception 'Paramètres invalides'; end if;
  -- Verrou : chaque créneau existant doit rester présent et identique dès qu'une réponse existe
  if exists (select 1 from public.votes where poll_id = p_id)
     and exists (
       select 1 from jsonb_array_elements(v_poll.options) old_o
       where not exists (select 1 from jsonb_array_elements(p_options) new_o where new_o = old_o.value)
     ) then
    raise exception 'Des participants ont déjà répondu : les créneaux existants ne peuvent plus être modifiés.';
  end if;
  update public.polls set options = p_options, settings = coalesce(p_settings, settings), updated_at = now() where id = p_id;
  return true;
end $$;

revoke execute on function public.admin_set_options(text, text, jsonb, jsonb) from public;
grant execute on function public.admin_set_options(text, text, jsonb, jsonb) to anon, authenticated;
