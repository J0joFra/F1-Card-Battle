/*
 * Video con premio (AdMob): SPENTI. La libreria AdMob è stata tolta dall'app (aggiunge l'ID pubblicità,
 * da dichiarare su Play Console). Per riattivarli: `npm install @capacitor-community/admob@7.2.0`,
 * ripristinare questo file dalla cronologia git (commit 96e03c7) e il meta-data APPLICATION_ID nel manifest.
 * Il resto (pannello nel negozio, verifica lato server admob-ssv, azione ad_reward) è già pronto.
 */
export const REWARDED_AD_UNIT = '';

export const adsAvailable = () => false;

export async function initAds(): Promise<boolean> {
  return false;
}

export async function showAdPrivacy() {
  /* niente annunci */
}

export async function watchRewardedAd(): Promise<string | null> {
  throw new Error('ads_off');
}
