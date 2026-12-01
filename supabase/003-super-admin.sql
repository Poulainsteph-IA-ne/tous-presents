-- Tous Présents : mise à jour n° 3 — super administrateur
-- À exécuter APRÈS 002-comptes.sql (Supabase > SQL Editor > New query > Run).
-- Un super administrateur peut voir et administrer TOUS les sondages.
-- Le script peut être relancé sans risque.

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

create or replace function public.tp_can_admin(p_id text, p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.polls
    where id = p_id
      and ((owner_id is not null and owner_id = auth.uid())
        or public.tp_is_super()
        or (owner_id is null and coalesce(p_token, '') <> '' and admin_token = p_token)));
$$;

create or replace function public.list_my_polls() returns json
language sql stable security definer set search_path = public, auth as $$
  select coalesce(json_agg(json_build_object(
           'id', p.id, 'title', p.title, 'created_at', p.created_at, 'closed', public.tp_is_closed(p),
           'votes', (select count(*) from public.votes v where v.poll_id = p.id),
           'mine', p.owner_id = auth.uid(),
           'owner_email', case when public.tp_is_super() then (select u.email from auth.users u where u.id = p.owner_id) end)
         order by p.created_at desc), '[]'::json)
  from public.polls p
  where auth.uid() is not null and (p.owner_id = auth.uid() or public.tp_is_super());
$$;

create or replace function public.am_i_super() returns boolean
language sql stable security definer set search_path = public as $$
  select public.tp_is_super();
$$;

revoke execute on function public.tp_is_super() from public, anon, authenticated;
revoke execute on function public.am_i_super() from public, anon;
grant execute on function public.am_i_super() to authenticated;
revoke execute on function public.list_my_polls() from public, anon;
grant execute on function public.list_my_polls() to authenticated;

-- ▼▼▼ Remplacez l'adresse ci-dessous par celle du compte à promouvoir (compte déjà créé sur le site) ▼▼▼
insert into public.tp_super_admins(user_id)
select id from auth.users where lower(email) = lower('VOTRE-ADRESSE@exemple.fr')
on conflict do nothing;

-- Vérification : doit afficher l'adresse du (des) super administrateur(s)
select u.email from public.tp_super_admins s join auth.users u on u.id = s.user_id;
