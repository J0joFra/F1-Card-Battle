// Edge Function "admob-ssv": verifica lato server dei video con premio (AdMob Server-Side Verification).
// Quando un giocatore guarda un video fino in fondo, Google chiama questo indirizzo con i dati del video firmati
// con la sua chiave. Se la firma è valida si salva la conferma in public.ad_views; il premio lo dà poi la
// Edge Function "game" (azione ad_reward), una volta sola per conferma.
// Va pubblicata SENZA verifica JWT (Google non manda token) e il suo indirizzo va messo nell'unità pubblicitaria
// su AdMob: https://<progetto>.supabase.co/functions/v1/admob-ssv
import { createClient } from 'npm:@supabase/supabase-js@2';

const KEYS_URL = 'https://www.gstatic.com/admob/reward/verifier-keys.json';
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

// chiavi pubbliche di Google (cambiano di rado): tenute in memoria per un giorno
let keys: { at: number; byId: Map<string, CryptoKey> } | null = null;
async function keyFor(id: string): Promise<CryptoKey | undefined> {
  if (!keys || Date.now() - keys.at > 86_400_000 || !keys.byId.has(id)) {
    const res = await fetch(KEYS_URL);
    if (!res.ok) throw new Error(`chiavi di Google non disponibili (${res.status})`);
    const body = (await res.json()) as { keys: { keyId: number | string; base64: string }[] };
    const byId = new Map<string, CryptoKey>();
    for (const k of body.keys) {
      const der = Uint8Array.from(atob(k.base64), (c) => c.charCodeAt(0));
      byId.set(String(k.keyId), await crypto.subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']));
    }
    keys = { at: Date.now(), byId };
  }
  return keys.byId.get(id);
}

// la firma di Google è in base64 "web safe" e in formato DER; WebCrypto la vuole come r||s (64 byte)
function derToRaw(sig: Uint8Array): Uint8Array {
  let i = 2; // 0x30, lunghezza
  if (sig[1] & 0x80) i += sig[1] & 0x7f;
  const read = () => {
    if (sig[i++] !== 0x02) throw new Error('firma non valida');
    const len = sig[i++];
    let n = sig.slice(i, i + len);
    i += len;
    while (n.length > 32 && n[0] === 0) n = n.slice(1);
    const out = new Uint8Array(32);
    out.set(n, 32 - n.length);
    return out;
  };
  const r = read();
  const s = read();
  const raw = new Uint8Array(64);
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}
const fromWebSafe = (s: string) => {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b + '='.repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    const query = url.search.slice(1);
    // il messaggio firmato è la query fino a "&signature=" (esclusa); signature e key_id sono sempre gli ultimi
    const cut = query.indexOf('&signature=');
    if (cut < 0) return new Response('missing signature', { status: 400 });
    const message = query.slice(0, cut);
    const signature = url.searchParams.get('signature') ?? '';
    const keyId = url.searchParams.get('key_id') ?? '';
    const key = await keyFor(keyId);
    if (!key) return new Response('unknown key', { status: 400 });
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(fromWebSafe(signature)), new TextEncoder().encode(message));
    if (!ok) return new Response('bad signature', { status: 403 });

    const nonce = url.searchParams.get('custom_data') ?? '';
    const transaction = url.searchParams.get('transaction_id') ?? '';
    // la prova dell'indirizzo dalla console di AdMob non ha il codice del gioco: firma valida, niente da salvare
    if (!NONCE.test(nonce) || !transaction) return new Response('ok');
    const { error } = await admin.from('ad_views').insert({
      nonce,
      transaction_id: transaction,
      ad_unit: url.searchParams.get('ad_unit'),
      reward_amount: Number(url.searchParams.get('reward_amount')) || null,
    });
    // 23505 = già salvata (Google a volte ripete la chiamata, o il codice è già stato usato): va bene così
    if (error && error.code !== '23505') throw error;
    return new Response('ok');
  } catch (e) {
    console.error('admob-ssv', e instanceof Error ? e.message : e);
    return new Response('error', { status: 500 });
  }
});
