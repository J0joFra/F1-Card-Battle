import type { Progress } from './collection';

/*
 * Video con premio (AdMob): guardi un video fino in fondo e ricevi crediti, al massimo AD_DAILY volte al giorno.
 * Il premio lo dà il server solo dopo che Google gli ha confermato la visione (verifica lato server, vedi
 * supabase/functions/admob-ssv): il telefono da solo non può regalarsi crediti.
 */
export const AD_CREDITS = 25;
export const AD_DAILY = 5;

export interface AdState {
  day: string; // giorno (AAAA-MM-GG) a cui si riferisce il conteggio
  n: number; // video premiati quel giorno
}

// video già premiati oggi e quanti ne restano
export function adStatus(p: Progress, date: string) {
  const s = p.ads;
  const used = s && s.day === date ? Math.max(0, Math.floor(Number(s.n)) || 0) : 0;
  return { used, left: Math.max(0, AD_DAILY - used) };
}

// premio di un video (null se oggi hai già raggiunto il massimo)
export function claimAd(p: Progress, date: string): Progress | null {
  const { used, left } = adStatus(p, date);
  if (!left) return null;
  return { ...p, credits: p.credits + AD_CREDITS, ads: { day: date, n: used + 1 } };
}

/*
 * Video a fine gara: moltiplica le monete della gara appena finita (×2 in allenamento e nelle sfide, ×3 in Ranked).
 * Il server ricorda solo l'ultima gara (Progress.matchBonus): un video per gara, poi il premio sparisce.
 */
export const MATCH_BONUS_MULT = { training: 2, ranked: 3 } as const;

export interface MatchBonus {
  credits: number; // monete della gara (prima vittoria del giorno compresa)
  mult: number; // moltiplicatore se guardi il video
}

// da salvare a fine gara (undefined se la gara non ha dato monete)
export const matchBonusFor = (credits: number, ranked: boolean): MatchBonus | undefined =>
  credits > 0 ? { credits, mult: ranked ? MATCH_BONUS_MULT.ranked : MATCH_BONUS_MULT.training } : undefined;

// monete in più del video a fine gara (0 se non c'è niente da moltiplicare)
export function matchBonusExtra(p: Progress): number {
  const b = p.matchBonus;
  if (!b) return 0;
  const credits = Math.max(0, Math.floor(Number(b.credits)) || 0);
  const mult = Math.min(MATCH_BONUS_MULT.ranked, Math.max(1, Math.floor(Number(b.mult)) || 1));
  return credits * (mult - 1);
}

export function claimMatchBonus(p: Progress): { progress: Progress; extra: number } | null {
  const extra = matchBonusExtra(p);
  if (!extra) return null;
  return { progress: { ...p, credits: p.credits + extra, matchBonus: undefined }, extra };
}

// codice casuale che accompagna il video fino al server (lo rimanda Google nella conferma)
export const AD_NONCE = /^[A-Za-z0-9_-]{16,64}$/;
