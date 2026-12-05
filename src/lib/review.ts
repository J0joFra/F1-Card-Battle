import { Capacitor } from '@capacitor/core';
import { askConfirm } from '../components/ConfirmDialog';

/*
 * Voto su Google Play (solo app Android), chiesto con una finestra del gioco: se il giocatore accetta
 * si apre la pagina del gioco sul Play Store.
 * Niente più In-App Review di Google: apriva una schermata trasparente sopra il gioco che, quando Google
 * decideva di non mostrare la finestra, faceva lampeggiare di bianco la Home dopo la partita.
 * Si chiede solo in un momento felice (una vittoria) e a chi gioca da un po', mai dopo una sconfitta;
 * al massimo una volta ogni REVIEW_GAP_DAYS giorni e REVIEW_MAX_ASKS volte in tutto.
 */

// pagina del gioco sul Play Store (stessa di shareCard, che però si carica solo quando si condivide)
const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.driverclash.app';

export const REVIEW_MIN_WINS = 5;
export const REVIEW_GAP_DAYS = 30;
export const REVIEW_MAX_ASKS = 3;
const KEY = 'dc_review';

interface ReviewState {
  at: number; // ultima richiesta (ms)
  n: number; // richieste fatte
}

function readState(): ReviewState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '') as ReviewState;
    if (typeof s?.at === 'number' && typeof s?.n === 'number') return s;
  } catch {
    /* niente di salvato */
  }
  return { at: 0, n: 0 };
}

// si può chiedere adesso? (regole del gioco, senza contare il limite di Google)
export function canAskReview(wins: number, state: ReviewState, now = Date.now()): boolean {
  if (wins < REVIEW_MIN_WINS || state.n >= REVIEW_MAX_ASKS) return false;
  return now - state.at >= REVIEW_GAP_DAYS * 86_400_000;
}

export async function maybeAskReview(wins: number, texts: { ask: string; rate: string }): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return;
  const state = readState();
  if (!canAskReview(wins, state)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), n: state.n + 1 }));
  } catch {
    /* senza memoria si chiede lo stesso: Google limita comunque */
  }
  if (await askConfirm(texts.ask, { confirmLabel: texts.rate })) window.open(PLAY_URL, '_blank');
}
