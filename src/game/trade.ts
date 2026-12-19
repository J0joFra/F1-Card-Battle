import { CARD_BY_ID } from './cards';
import { addCards, type Progress } from './collection';
import type { Card } from '../types';

/*
 * Scambi tra amici: una carta doppia per una carta doppia dell'amico, della stessa rarità.
 * - si dà solo un doppione (ne resta sempre almeno una copia) e la stessa carta si cede al massimo 2 volte;
 * - si riceve solo una carta che non si ha (lo scambio serve a completare la collezione);
 * - al massimo 3 scambi al giorno a testa, e solo con amici aggiunti da almeno 2 giorni;
 * - la proposta resta valida 24 ore; il server ricontrolla tutto quando l'amico accetta.
 */

export const TRADE_MAX_GIVE = 2; // volte in cui si può cedere la stessa carta
export const TRADE_DAILY = 3; // scambi conclusi al giorno, per giocatore
export const TRADE_FRIEND_MS = 48 * 3_600_000; // amici da almeno 2 giorni
export const TRADE_TTL_MS = 24 * 3_600_000; // una proposta scade dopo 24 ore
export const TRADE_PENDING_MAX = 3; // proposte in attesa che puoi avere aperte

export interface TradeState {
  given?: Record<string, number>; // carta → volte in cui l'hai ceduta
  day?: string; // giorno dell'ultimo scambio concluso
  n?: number; // scambi conclusi quel giorno
  mDay?: string; // bacheca: giorno dell'ultima carta ceduta a chi la chiedeva
  m?: number; // bacheca: carte cedute quel giorno
}

const stateOf = (p: Progress): TradeState => (p.trade && typeof p.trade === 'object' ? p.trade : {});

// le carte Carriera si sbloccano completando le scuderie del pilota: non si scambiano
export const tradeableCard = (c: Card | undefined): c is Card => !!c && c.kind !== 'career';

export const timesGiven = (p: Progress, id: string) => Math.max(0, Math.floor(Number(stateOf(p).given?.[id]) || 0));

export const tradesToday = (p: Progress, date: string) => {
  const s = stateOf(p);
  return s.day === date ? Math.max(0, Math.floor(Number(s.n) || 0)) : 0;
};

// carte che puoi cedere: doppioni, non ancora ceduti 2 volte
export function giveable(p: Progress): Card[] {
  const out: Card[] = [];
  for (const [id, n] of Object.entries(p.owned)) {
    const c = CARD_BY_ID.get(id);
    if (n >= 2 && tradeableCard(c) && timesGiven(p, id) < TRADE_MAX_GIVE) out.push(c);
  }
  return out;
}

// cosa può entrare in uno scambio tra me e l'amico: i miei doppioni che lui non ha, i suoi che io non ho
export function tradeOptions(me: Progress, friend: Progress) {
  return {
    mine: giveable(me).filter((c) => !friend.owned[c.id]),
    theirs: giveable(friend).filter((c) => !me.owned[c.id]),
  };
}

// Motivo per cui lo scambio "from dà give, riceve want" non si può fare (null se va bene).
export function tradeProblem(from: Progress, to: Progress, give: Card, want: Card, date: string): string | null {
  if (!tradeableCard(give) || !tradeableCard(want) || give.id === want.id) return 'trade_bad_card';
  if (give.rarity !== want.rarity) return 'trade_rarity';
  if ((from.owned[give.id] ?? 0) < 2 || timesGiven(from, give.id) >= TRADE_MAX_GIVE) return 'trade_not_yours';
  if ((to.owned[want.id] ?? 0) < 2 || timesGiven(to, want.id) >= TRADE_MAX_GIVE) return 'trade_not_theirs';
  if (from.owned[want.id] || to.owned[give.id]) return 'trade_already_owned';
  if (tradesToday(from, date) >= TRADE_DAILY || tradesToday(to, date) >= TRADE_DAILY) return 'trade_daily_limit';
  return null;
}

// una parte dello scambio: cede `out`, riceve `inn` (con l'eventuale Carriera sbloccata), conta lo scambio
function side(p: Progress, out: Card, inn: Card, date: string, now: number) {
  const owned = { ...p.owned, [out.id]: p.owned[out.id] - 1 };
  const got = addCards({ ...p, owned }, [inn]);
  const s = stateOf(p);
  const trade: TradeState = {
    given: { ...s.given, [out.id]: timesGiven(p, out.id) + 1 },
    day: date,
    n: tradesToday(p, date) + 1,
  };
  return { progress: { ...got.progress, trade, updatedAt: now }, unlockedCareers: got.unlockedCareers };
}

// applica lo scambio ai due profili (da chiamare solo se tradeProblem è null)
export function applyTrade(from: Progress, to: Progress, give: Card, want: Card, date: string, now: number) {
  return { from: side(from, give, want, date, now), to: side(to, want, give, date, now) };
}

/*
 * Bacheca scambi (con tutti, non solo amici): metti in bacheca un tuo doppione e chiedi fino a 3 carte della
 * stessa rarità che non hai. Chi ha una di quelle carte doppia può cedertela: riceve il tuo doppione più
 * MARKET_REWARD crediti. L'offerta resta in bacheca 4 ore.
 * - chi offre: al massimo MARKET_OPEN_MAX offerte aperte, con carte diverse; il doppione resta suo finché
 *   qualcuno non accetta (il server ricontrolla tutto in quel momento);
 * - chi cede: solo un doppione (ne resta sempre una copia), al massimo MARKET_FILL_DAILY volte al giorno;
 * - per tutti e due vale il limite di TRADE_MAX_GIVE cessioni della stessa carta.
 */
export const MARKET_TTL_MS = 4 * 3_600_000;
export const MARKET_WANTS_MAX = 3;
export const MARKET_REWARD = 10;
export const MARKET_OPEN_MAX = 2;
export const MARKET_FILL_DAILY = 5;

const marketToday = (p: Progress, date: string) => {
  const s = stateOf(p);
  return s.mDay === date ? Math.max(0, Math.floor(Number(s.m) || 0)) : 0;
};
export const marketFillsToday = marketToday;

// puoi cedere questa carta? (doppione, non già ceduta TRADE_MAX_GIVE volte)
export const canGive = (p: Progress, c: Card | undefined) =>
  tradeableCard(c) && (p.owned[c.id] ?? 0) >= 2 && timesGiven(p, c.id) < TRADE_MAX_GIVE;

// Motivo per cui l'offerta "cedo give, cerco wants" non si può mettere in bacheca (null se va bene).
export function offerProblem(owner: Progress, give: Card, wants: Card[]): string | null {
  if (!tradeableCard(give) || !wants.length || wants.length > MARKET_WANTS_MAX) return 'trade_bad_card';
  if (new Set(wants.map((c) => c.id)).size !== wants.length) return 'trade_bad_card';
  if (wants.some((c) => !tradeableCard(c) || c.id === give.id)) return 'trade_bad_card';
  if (wants.some((c) => c.rarity !== give.rarity)) return 'trade_rarity';
  if (!canGive(owner, give)) return 'trade_not_yours';
  if (wants.some((c) => owner.owned[c.id])) return 'trade_already_owned';
  return null;
}

// Motivo per cui taker non può cedere `want` in cambio di `give` dell'offerta di owner (null se va bene).
export function fillProblem(owner: Progress, taker: Progress, give: Card, want: Card, date: string): string | null {
  if (!canGive(owner, give)) return 'mk_gone'; // chi offriva non ha più il doppione
  if (!canGive(taker, want)) return 'trade_not_yours';
  if (marketToday(taker, date) >= MARKET_FILL_DAILY) return 'mk_daily_limit';
  return null;
}

// Applica lo scambio della bacheca: owner riceve `want`, taker riceve `give` e i crediti del premio.
export function applyFill(owner: Progress, taker: Progress, give: Card, want: Card, date: string, now: number) {
  const pass = (p: Progress, out: Card, inn: Card) => {
    const owned = { ...p.owned, [out.id]: p.owned[out.id] - 1 };
    const got = addCards({ ...p, owned }, [inn]);
    const s = stateOf(p);
    return { got, trade: { ...s, given: { ...s.given, [out.id]: timesGiven(p, out.id) + 1 } } as TradeState };
  };
  const o = pass(owner, give, want);
  const t = pass(taker, want, give);
  return {
    owner: { progress: { ...o.got.progress, trade: o.trade, updatedAt: now }, unlockedCareers: o.got.unlockedCareers },
    taker: {
      progress: {
        ...t.got.progress,
        credits: t.got.progress.credits + MARKET_REWARD,
        trade: { ...t.trade, mDay: date, m: marketToday(taker, date) + 1 },
        updatedAt: now,
      },
      unlockedCareers: t.got.unlockedCareers,
    },
  };
}
