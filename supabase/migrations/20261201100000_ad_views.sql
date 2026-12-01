-- Video con premio (AdMob): Google conferma ogni video guardato fino in fondo chiamando la Edge Function
-- "admob-ssv" (verifica della firma di Google). La conferma si salva qui con il codice casuale scelto dal
-- telefono (nonce); poi la Edge Function "game" la usa una volta sola per dare il premio (vedi src/game/adReward.ts).
-- Come le altre tabelle del gioco: RLS attiva e nessuna regola, la toccano solo le Edge Function.
create table if not exists public.ad_views (
  nonce text primary key,
  transaction_id text not null unique, -- id del video secondo Google: la stessa conferma non si salva due volte
  ad_unit text,
  reward_amount integer,
  created_at timestamptz not null default now(),
  claimed_by uuid references auth.users (id) on delete set null,
  claimed_at timestamptz
);
create index if not exists ad_views_created on public.ad_views (created_at);
alter table public.ad_views enable row level security;
