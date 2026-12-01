-- Classifica Ranked: i primi 100 per coppe, fotografati una volta al giorno (giorno UTC).
-- Il numero "#posizione" sul profilo resta fisso per tutta la giornata; il giorno dopo si ricalcola,
-- così si può entrare, salire, scendere o uscire dalla top 100.
-- Come le altre tabelle del gioco: RLS attiva e nessuna regola, le legge solo la Edge Function "game".
create table if not exists public.ranked_board (
  user_id uuid primary key references auth.users (id) on delete cascade,
  rank integer not null,
  points integer not null
);
alter table public.ranked_board enable row level security;

create table if not exists public.ranked_board_meta (
  id integer primary key default 1 check (id = 1),
  day date not null
);
alter table public.ranked_board_meta enable row level security;

-- Rifà la classifica se è di un altro giorno (chiamata dalla Edge Function prima di leggere le posizioni).
-- Solo profili attivi con nickname e almeno 1 coppa; a pari coppe passa avanti chi ha giocato più di recente.
create or replace function public.ranked_board_refresh(today date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.ranked_board_meta where id = 1 and day = today) then return; end if;
  perform pg_advisory_xact_lock(hashtext('ranked_board_refresh'));
  if exists (select 1 from public.ranked_board_meta where id = 1 and day = today) then return; end if;
  delete from public.ranked_board where true;
  insert into public.ranked_board (user_id, rank, points)
  select id, row_number() over (order by pts desc, last_seen desc nulls last, id), pts
  from (
    select p.id, coalesce((p.progress -> 'ranked' ->> 'points')::integer, 0) as pts, p.last_seen
    from public.profiles p
    where p.moved_to is null and p.nickname is not null
  ) x
  where pts > 0
  order by pts desc, last_seen desc nulls last, id
  limit 100;
  insert into public.ranked_board_meta (id, day) values (1, today) on conflict (id) do update set day = excluded.day;
end;
$$;
revoke execute on function public.ranked_board_refresh(date) from public, anon, authenticated;
grant execute on function public.ranked_board_refresh(date) to service_role;
