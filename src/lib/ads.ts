import { Capacitor } from '@capacitor/core';
import { AdMob, AdmobConsentStatus, RewardAdPluginEvents } from '@capacitor-community/admob';
import type { PluginListenerHandle } from '@capacitor/core';
import { holdMusic } from './feedback';

/*
 * Video con premio (AdMob), solo nell'app Android.
 * Per attivarli servono gli ID del tuo account AdMob:
 *  - ID dell'unità pubblicitaria "Con premio" qui sotto (REWARDED_AD_UNIT);
 *  - ID dell'app in android/app/src/main/res/values/strings.xml (admob_app_id).
 * Finché REWARDED_AD_UNIT è vuoto il pulsante nel negozio non compare.
 * Il premio lo dà il server dopo la conferma di Google (supabase/functions/admob-ssv).
 */
export const REWARDED_AD_UNIT = '';

export const adsAvailable = () => Capacitor.getPlatform() === 'android' && REWARDED_AD_UNIT !== '';

let ready: Promise<boolean> | null = null;

// All'avvio: consenso privacy (obbligatorio in Europa, finestra di Google) e poi avvio di AdMob.
export function initAds(): Promise<boolean> {
  if (!adsAvailable()) return Promise.resolve(false);
  ready ??= (async () => {
    try {
      const info = await AdMob.requestConsentInfo();
      if (info.isConsentFormAvailable && info.status === AdmobConsentStatus.REQUIRED) await AdMob.showConsentForm();
    } catch {
      /* senza risposta sul consenso si va avanti: Google mostrerà solo annunci non personalizzati */
    }
    try {
      await AdMob.initialize({});
      return true;
    } catch {
      ready = null;
      return false;
    }
  })();
  return ready;
}

// Le impostazioni della privacy degli annunci (per cambiare il consenso dato): link nelle impostazioni del gioco.
export async function showAdPrivacy() {
  if (!(await initAds())) return;
  try {
    await AdMob.showPrivacyOptionsForm();
  } catch {
    /* niente da mostrare fuori dall'Europa */
  }
}

// codice casuale del video: viaggia con il video fino a Google, che lo rimanda al server nella conferma
function newNonce() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/*
 * Mostra un video con premio. Restituisce il codice del video se è stato guardato fino in fondo,
 * null se il giocatore l'ha chiuso prima. Errore se il video non si carica (nessun annuncio, niente rete).
 */
export async function watchRewardedAd(): Promise<string | null> {
  if (!(await initAds())) throw new Error('ads_off');
  const nonce = newNonce();
  await AdMob.prepareRewardVideoAd({ adId: REWARDED_AD_UNIT, ssv: { customData: nonce } });
  const handles: PluginListenerHandle[] = [];
  let rewarded = false;
  try {
    holdMusic(true);
    // il video finisce quando il giocatore lo chiude (o se non si riesce a mostrarlo)
    await new Promise<void>((resolve) => {
      void Promise.all([
        AdMob.addListener(RewardAdPluginEvents.Rewarded, () => {
          rewarded = true;
        }),
        AdMob.addListener(RewardAdPluginEvents.Dismissed, () => resolve()),
        AdMob.addListener(RewardAdPluginEvents.FailedToShow, () => resolve()),
      ]).then((h) => {
        handles.push(...h);
        AdMob.showRewardVideoAd().catch(() => resolve());
      });
    });
  } finally {
    holdMusic(false);
    for (const h of handles) void h.remove();
  }
  return rewarded ? nonce : null;
}
