import { Capacitor } from '@capacitor/core';
import { AdMob, AdmobConsentStatus, RewardAdPluginEvents } from '@capacitor-community/admob';
import type { PluginListenerHandle } from '@capacitor/core';
import { holdMusic } from './feedback';

/*
 * Video con premio (AdMob), solo nelle app Android e iOS.
 *  - ID delle unità pubblicitarie "Con premio" qui sotto, una per sistema (un'unità vuota = niente video su quel sistema);
 *  - ID dell'app Android in android/app/src/main/res/values/strings.xml (admob_app_id),
 *    ID dell'app iOS in ios/App/App/Info.plist (GADApplicationIdentifier).
 * Il premio lo dà il server dopo la conferma di Google (supabase/functions/admob-ssv).
 */
const REWARDED_AD_UNITS: Record<string, string> = {
  android: 'ca-app-pub-8762257220044998/5483904034', // "Video crediti negozio"
  ios: '', // da creare nella console AdMob (app iOS → unità "Con premio") e incollare qui
};

const adUnit = () => REWARDED_AD_UNITS[Capacitor.getPlatform()] ?? '';

export const adsAvailable = () => adUnit() !== '';

// iOS: dopo il consenso europeo, la richiesta di Apple per gli annunci personalizzati (App Tracking Transparency)
async function askTracking() {
  if (Capacitor.getPlatform() !== 'ios') return;
  try {
    const { status } = await AdMob.trackingAuthorizationStatus();
    if (status === 'notDetermined') await AdMob.requestTrackingAuthorization();
  } catch {
    /* senza risposta: annunci non personalizzati */
  }
}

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
    await askTracking();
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
  await AdMob.prepareRewardVideoAd({ adId: adUnit(), ssv: { customData: nonce } });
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
