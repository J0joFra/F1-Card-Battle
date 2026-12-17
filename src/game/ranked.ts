import type { Progress } from './collection';
import type { MatchOutcome, Rng, Side } from './engine';
import type { Card } from '../types';

/*
 * Gara classificata (stile Clash Royale): sfide online contro altri giocatori con punti simili.
 * I punti campionato decidono il campionato: dal Karting alla Formula 1.
 * Si può retrocedere di campionato, ma le coppe non scendono mai sotto zero.
 */

// il Karting è diviso nelle sue categorie: OK-Junior, OK, KZ
export const LEAGUES = [
  { id: 'okj', min: 0 },
  { id: 'ok', min: 500 },
  { id: 'kz', min: 1000 },
  { id: 'f4', min: 1500 },
  { id: 'fr', min: 2000 },
  { id: 'f3', min: 2600 },
  { id: 'f2', min: 3200 },
  { id: 'f1', min: 4000 },
] as const;
export type LeagueId = (typeof LEAGUES)[number]['id'];

export const RANKED_POINTS = { player: 25, draw: 5, cpu: -19 } as const;
// Contro il bot (quando nessun giocatore del campionato è online): coppe vinte dimezzate, quelle perse uguali.
export const RANKED_BOT_POINTS = { player: 12, draw: 2, cpu: RANKED_POINTS.cpu } as const;
// in coda si cerca prima un giocatore vero per PLAYER_WAIT_MS; se non arriva nessuno, ancora BOT_EXTRA_MS
// (con il conto alla rovescia a schermo) e poi si corre contro il bot
export const PLAYER_WAIT_MS = 7_000;
export const BOT_EXTRA_MS = 3_000;
export const BOT_AFTER_MS = PLAYER_WAIT_MS + BOT_EXTRA_MS;

// Abbandono: chi esce perde poche coppe e chi resta ne prende poche, così regalare vittorie non conviene
// (un secondo account o un amico che abbandona subito). Se l'avversario esce prima di RANKED_MIN_ROUNDS round,
// chi resta non prende nemmeno i premi della partita (crediti, vittorie).
// Contro lo stesso avversario valgono coppe solo le prime RANKED_SAME_OPPONENT gare classificate in 24 ore.
export const RANKED_FORFEIT = { winner: 3, quitter: -7 } as const;
export const RANKED_MIN_ROUNDS = 3;
export const RANKED_SAME_OPPONENT = 3;

// Oro ammesse nel mazzo in ogni campionato (Platino e Leggendaria restano limitate come sempre):
// più si sale, più i mazzi sono fatti di Oro; in Formula 1 nessun limite (7 su 7).
export const LEAGUE_MAX_ORO = [1, 2, 2, 3, 4, 5, 6, 7];
// Platino + Leggendaria ammesse: nel Karting OK-Junior e OK nessuna card sopra l'Oro, poi i limiti di sempre (2)
export const LEAGUE_MAX_TOP = [0, 0, 2, 2, 2, 2, 2, 2];

// premio della prima promozione in ogni campionato: pacchetti base da aprire e crediti
export const PROMOTION_REWARD: { packs: number; credits: number }[] = [
  { packs: 0, credits: 0 },
  { packs: 0, credits: 50 },
  { packs: 1, credits: 50 },
  { packs: 1, credits: 100 },
  { packs: 2, credits: 150 },
  { packs: 2, credits: 250 },
  { packs: 3, credits: 350 },
  { packs: 5, credits: 500 },
];

// Inviti: chi porta un amico (che crea l'account con il suo codice) riceve 2 pacchetti base, per al massimo 10 amici.
export const REFERRAL_PACKS = 2;
export const MAX_REFERRALS = 10;

export interface RankedState {
  points: number;
  best: number; // campionato più alto raggiunto (per dare il premio di promozione una volta sola)
}

export const rankedOf = (p: Progress): RankedState => ({ points: p.ranked?.points ?? 0, best: p.ranked?.best ?? 0 });

export function leagueOf(points: number): number {
  let i = 0;
  while (i + 1 < LEAGUES.length && points >= LEAGUES[i + 1].min) i++;
  return i;
}

// Punti del campionato in cui si trova il giocatore: la gara classificata abbina solo giocatori dello stesso campionato.
export function leagueRange(points: number): { lo: number; hi: number } {
  const i = leagueOf(points);
  return { lo: LEAGUES[i].min, hi: i + 1 < LEAGUES.length ? LEAGUES[i + 1].min - 1 : Number.MAX_SAFE_INTEGER };
}

// avanzamento nel campionato (0-1) e punti per il prossimo (null in F1)
export function leagueProgress(points: number) {
  const i = leagueOf(points);
  const next = LEAGUES[i + 1];
  if (!next) return { league: i, ratio: 1, toNext: null };
  const from = LEAGUES[i].min;
  return { league: i, ratio: (points - from) / (next.min - from), toNext: next.min - points };
}

export interface RankedResult {
  delta: number;
  points: number;
  league: number;
  promoted?: number; // nuovo campionato raggiunto per la prima volta
  noPoints?: 'same'; // nessuna coppa: già troppe gare con questo avversario oggi
  forfeit?: boolean; // gara finita per abbandono (coppe ridotte)
  bot?: boolean; // gara contro il bot (coppe vinte dimezzate)
  packs?: number;
  credits?: number;
}

// Fine di una gara classificata: punti, eventuale promozione e premio (dal punto di vista del giocatore).
export function applyRanked(p: Progress, outcome: Exclude<MatchOutcome, null>, forfeit = false, bot = false): { progress: Progress; result: RankedResult } {
  const r = rankedOf(p);
  // si può retrocedere di campionato, ma le coppe non scendono mai sotto zero
  const change = forfeit ? (outcome === 'player' ? RANKED_FORFEIT.winner : RANKED_FORFEIT.quitter) : (bot ? RANKED_BOT_POINTS : RANKED_POINTS)[outcome];
  const points = Math.max(0, r.points + change);
  const league = leagueOf(points);
  const result: RankedResult = { delta: points - r.points, points, league, ...(forfeit ? { forfeit: true } : {}), ...(bot ? { bot: true } : {}) };
  let next: Progress = { ...p, ranked: { points, best: Math.max(r.best, league) } };
  if (league > r.best) {
    let packs = 0;
    let credits = 0;
    for (let i = r.best + 1; i <= league; i++) {
      packs += PROMOTION_REWARD[i].packs;
      credits += PROMOTION_REWARD[i].credits;
    }
    next = { ...next, packs: next.packs + packs, credits: next.credits + credits };
    Object.assign(result, { promoted: league, packs, credits });
  }
  return { progress: next, result };
}

// Chi guida il primo round: chi ha la carta più debole (overall più basso). A parità si confronta la seconda
// più debole, poi la terza…; mazzi uguali: chi ha meno coppe; ancora pari: a sorte.
// (player = host, cpu = ospite)
export function firstLeader(host: Card[], guest: Card[], hostPoints: number, guestPoints: number, rng: Rng): Side {
  const a = host.map((c) => c.ovr).sort((x, y) => x - y);
  const b = guest.map((c) => c.ovr).sort((x, y) => x - y);
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? 'player' : 'cpu';
  if (hostPoints !== guestPoints) return hostPoints < guestPoints ? 'player' : 'cpu';
  return rng() < 0.5 ? 'player' : 'cpu';
}

// Coda: si cerca un avversario con punti vicini (sempre dello stesso campionato, vedi leagueRange);
// più si aspetta, più la ricerca si allarga dentro il campionato.
export const QUEUE_WINDOW = (waitedMs: number) => Math.min(1500, 100 + Math.floor(waitedMs / 1000) * 15);
export const QUEUE_FRESH_MS = 12_000; // in coda solo chi ha controllato da poco (app ancora aperta)
export const QUEUE_POLL_MS = 3000;
