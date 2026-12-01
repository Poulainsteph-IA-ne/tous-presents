-- Tous Présents · 007 : invitations par e-mail
-- À exécuter une fois dans Supabase (SQL Editor → New query → Run), après les scripts 002 à 006.
--
-- - Chaque invitation reçoit un lien individuel : jeton aléatoire de 192 bits,
--   stocké uniquement sous forme d'empreinte SHA-256, valable 90 jours.
-- - Limites anti-abus : 50 destinataires par envoi, 100 invitations par 24 h et par compte
--   (300 pour un super administrateur), pas de nouvel envoi à la même adresse
--   pour le même sondage pendant 12 h.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.tp_invitations (
  id uuid primary key default gen_random_uuid(),
  poll_id text not null references public.polls(id) on delete cascade,
  sender_id uuid not null,
  email text not null,
  token_hash text not null unique,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days',
  opened_at timestamptz
);
create index if not exists tp_invitations_sender_idx on public.tp_invitations (sender_id, created_at);
create index if not exists tp_invitations_poll_idx on public.tp_invitations (poll_id, email);
alter table public.tp_invitations enable row level security;
revoke all on table public.tp_invitations from anon, authenticated;

create or replace function public.tp_hash_token(p text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(p, 'sha256'), 'hex');
$$;

-- Crée les invitations (réservé à l'administrateur du sondage) et renvoie les jetons en clair,
-- une seule fois, pour construire les liens. Les adresses déjà invitées depuis moins de 12 h sont ignorées.
create or replace function public.create_invitations(p_id text, p_emails text[])
returns table (email text, token text)
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := case when public.tp_is_super() then 300 else 100 end;
  v_used int;
  v_list text[];
  v_email text;
  v_token text;
begin
  if v_uid is null then
    raise exception 'Connectez-vous pour envoyer des invitations' using errcode = '42501';
  end if;
  if not public.tp_can_admin(p_id, '') then
    raise exception 'Seul l''administrateur du sondage peut envoyer des invitations' using errcode = '42501';
  end if;

  select array_agg(distinct lower(trim(e))) into v_list
  from unnest(coalesce(p_emails, '{}')) e
  where trim(e) <> '';
  if v_list is null then
    raise exception 'Indiquez au moins une adresse e-mail';
  end if;
  if array_length(v_list, 1) > 50 then
    raise exception '50 destinataires au maximum par envoi';
  end if;
  foreach v_email in array v_list loop
    if v_email !~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[a-z]{2,}$' or length(v_email) > 254 then
      raise exception 'Adresse e-mail invalide : %', v_email;
    end if;
  end loop;

  select count(*) into v_used from public.tp_invitations
  where sender_id = v_uid and created_at > now() - interval '24 hours';

  foreach v_email in array v_list loop
    continue when exists (
      select 1 from public.tp_invitations i
      where i.poll_id = p_id and i.email = v_email and i.status <> 'failed'
        and i.created_at > now() - interval '12 hours');
    if v_used >= v_limit then
      raise exception 'Limite atteinte : % invitations par 24 heures. Réessayez plus tard.', v_limit;
    end if;
    v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');
    insert into public.tp_invitations (poll_id, sender_id, email, token_hash)
    values (p_id, v_uid, v_email, public.tp_hash_token(v_token));
    v_used := v_used + 1;
    email := v_email;
    token := v_token;
    return next;
  end loop;
end;
$$;

-- Enregistre le résultat de l'envoi (appelé par la fonction d'envoi, au nom de l'expéditeur).
create or replace function public.mark_invitations(p_tokens text[], p_status text) returns int
language sql security definer set search_path = public, extensions as $$
  with u as (
    update public.tp_invitations set status = p_status
    where p_status in ('sent', 'failed')
      and sender_id = auth.uid()
      and token_hash in (select public.tp_hash_token(t) from unnest(coalesce(p_tokens, '{}')) t)
    returning 1)
  select count(*)::int from u;
$$;

-- Vérifie un lien d'invitation individuel et note sa première ouverture.
create or replace function public.open_invitation(p_id text, p_token text) returns boolean
language sql security definer set search_path = public, extensions as $$
  with u as (
    update public.tp_invitations set opened_at = coalesce(opened_at, now())
    where poll_id = p_id
      and token_hash = public.tp_hash_token(coalesce(p_token, ''))
      and expires_at > now()
    returning 1)
  select exists (select 1 from u);
$$;

-- Statistiques d'invitations d'un sondage (administrateur uniquement).
create or replace function public.invitation_stats(p_id text) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.tp_can_admin(p_id, '') then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return (select json_build_object(
    'sent', count(*) filter (where status = 'sent'),
    'opened', count(*) filter (where status = 'sent' and opened_at is not null))
    from public.tp_invitations where poll_id = p_id);
end;
$$;

revoke execute on function public.tp_hash_token(text) from public, anon, authenticated;
revoke execute on function public.create_invitations(text, text[]) from public, anon;
revoke execute on function public.mark_invitations(text[], text) from public, anon;
revoke execute on function public.invitation_stats(text) from public, anon;
grant execute on function public.create_invitations(text, text[]) to authenticated;
grant execute on function public.mark_invitations(text[], text) to authenticated;
grant execute on function public.invitation_stats(text) to authenticated;
grant execute on function public.open_invitation(text, text) to anon, authenticated;
