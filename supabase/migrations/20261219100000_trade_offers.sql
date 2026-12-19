-- Bacheca scambi (con tutti, regole in src/game/trade.ts): owner mette in bacheca un doppione `give` e chiede
-- una delle carte `wants`; chi la cede (taker) riceve `give`. Come le altre tabelle del gioco: RLS attiva e
-- nessuna regola, le gestisce solo la Edge Function "game".
create table if not exists public.trade_offers (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users (id) on delete cascade,
  give text not null,
  wants text[] not null check (cardinality(wants) between 1 and 3),
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  taker uuid references auth.users (id) on delete set null,
  got text
);
create index if not exists trade_offers_open on public.trade_offers (created_at desc) where status = 'open';
create index if not exists trade_offers_owner on public.trade_offers (owner, created_at desc);
create index if not exists trade_offers_taker on public.trade_offers (taker, created_at desc) where taker is not null;
alter table public.trade_offers enable row level security;

-- Conclude un'offerta in un'unica transazione: salva i due profili solo se nessuno li ha cambiati nel frattempo
-- (version) e segna l'offerta come conclusa solo se era ancora aperta. Altrimenti non cambia nulla e restituisce
-- false (il server ricontrolla e riprova).
create or replace function public.offer_complete(
  p_offer uuid, p_got text,
  a uuid, a_progress jsonb, a_version integer,
  b uuid, b_progress jsonb, b_version integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.trade_offers set status = 'done', resolved_at = now(), taker = b, got = p_got
    where id = p_offer and status = 'open' and owner = a;
  if not found then return false; end if;
  update public.profiles set progress = a_progress, version = a_version + 1 where id = a and version = a_version;
  if not found then raise exception 'trade_conflict'; end if;
  update public.profiles set progress = b_progress, version = b_version + 1 where id = b and version = b_version;
  if not found then raise exception 'trade_conflict'; end if;
  return true;
exception
  when raise_exception then
    if sqlerrm = 'trade_conflict' then return false; end if;
    raise;
end;
$$;
revoke execute on function public.offer_complete(uuid, text, uuid, jsonb, integer, uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.offer_complete(uuid, text, uuid, jsonb, integer, uuid, jsonb, integer) to service_role;
