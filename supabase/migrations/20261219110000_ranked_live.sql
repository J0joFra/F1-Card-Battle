-- Classifica Ranked in tempo reale: la top 100 si calcola a ogni richiesta dai punti attuali (prima era fissata una
-- volta al giorno in ranked_board, che resta ma non si usa più). A pari coppe passa avanti chi le ha da prima
-- (id stabile, così l'ordine non balla a ogni aggiornamento della presenza).
create or replace function public.ranked_live()
returns table (user_id uuid, rank integer, points integer)
language sql
stable
security definer
set search_path = ''
as $$
  select id, (row_number() over (order by pts desc, id))::integer, pts
  from (
    select p.id, coalesce((p.progress -> 'ranked' ->> 'points')::integer, 0) as pts
    from public.profiles p
    where p.moved_to is null and p.nickname is not null
  ) x
  where pts > 0
  order by pts desc, id
  limit 100;
$$;
revoke execute on function public.ranked_live() from public, anon, authenticated;
grant execute on function public.ranked_live() to service_role;
