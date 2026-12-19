import type { Progress } from './collection';

/*
 * Popup "Novità" (una volta sola, alla prima apertura dopo l'aggiornamento) ed evento inviti collegato:
 * dal momento in cui il giocatore apre il popup, per EVENT_MS, ogni amico NUOVO che ha invitato (si è iscritto
 * con il suo codice) e con cui finisce una sfida tra amici gli vale EVENT_CREDITS crediti e EVENT_PACKS
 * pacchetti, al massimo EVENT_MAX volte. Lo decide il server: l'inizio dell'evento lo segna lui.
 */
export const NEWS_ID = '1k-2026-12';
export const EVENT_MS = 7 * 24 * 3_600_000;
export const EVENT_CREDITS = 50;
export const EVENT_PACKS = 2;
export const EVENT_MAX = 5;

export interface NewsState {
  seen?: string; // ultimo popup Novità visto
  event?: { id: string; until: number; got: string[] }; // evento inviti: fine (ms) e amici già premiati
  shout?: string; // messaggio personale dello sviluppatore già letto (etichetta dell'account)
}

export const newsOf = (p: Progress): NewsState => (p.news && typeof p.news === 'object' ? p.news : {});

// popup visto: si segna, e parte l'evento (una volta sola per popup)
export function markNewsSeen(p: Progress, id: string, now: number): Progress {
  const n = newsOf(p);
  if (id !== NEWS_ID) return p;
  const event = n.event?.id === id ? n.event : { id, until: now + EVENT_MS, got: [] };
  return { ...p, news: { ...n, seen: id, event } };
}

export function eventActive(p: Progress, now: number) {
  const e = newsOf(p).event;
  return !!e && e.id === NEWS_ID && now < e.until;
}

// premio per aver finito una sfida con `friend`, che si è iscritto con il tuo codice; null se non spetta
export function inviteReward(p: Progress, friend: string, invitedByMe: boolean, now: number) {
  if (!invitedByMe || !eventActive(p, now)) return null;
  const e = newsOf(p).event!;
  const got = Array.isArray(e.got) ? e.got : [];
  if (got.includes(friend) || got.length >= EVENT_MAX) return null;
  return {
    progress: {
      ...p,
      credits: p.credits + EVENT_CREDITS,
      packs: p.packs + EVENT_PACKS,
      news: { ...newsOf(p), event: { ...e, got: [...got, friend] } },
    },
    reward: { credits: EVENT_CREDITS, packs: EVENT_PACKS },
  };
}
