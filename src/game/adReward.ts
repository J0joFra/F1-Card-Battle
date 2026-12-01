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

// codice casuale che accompagna il video fino al server (lo rimanda Google nella conferma)
export const AD_NONCE = /^[A-Za-z0-9_-]{16,64}$/;
