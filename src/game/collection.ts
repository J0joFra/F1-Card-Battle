import type { TradeState } from './trade';
import type { NewsState } from './news';
import type { LoginState } from './loginReward';
import type { AdState, MatchBonus } from './adReward';
import type { Card, Rarity } from '../types';
import { ALL_CARDS, CARD_BY_ID, careerCardOf, cardsOfRarity, teamCardsOfDriver, isCollectOnly } from './cards';
import { DECK_SIZE, JOLLY_KINDS, shuffle, type JollyKind, type Rng } from './engine';
import { MAX_TOP, deckProblems, decksProblems, fillDeck, fillDecks, type DeckCaps } from './deckRules';
import { emptyDaily, type DailyState, type MissionsState } from './daily';
import { LEAGUE_MAX_ORO, LEAGUE_MAX_TOP, leagueOf } from './ranked';

export const WINS_PER_PACK = 10;
// sfida contro un amico: crediti extra per vittoria e pareggio (oltre alla vittoria che conta per il pacchetto)
export const FRIEND_WIN_CREDITS = 10;
export const FRIEND_DRAW_CREDITS = 5;
// partita contro la CPU giocata fino in fondo: qualche credito anche se perdi (abbandonare non dà nulla)
export const MATCH_CREDITS = { player: 8, draw: 5, cpu: 3 } as const;
// prima vittoria della giornata (contro la CPU o un amico)
export const FIRST_WIN_CREDITS = 25;
export const PACK_SIZE = 5;
// Economia: in una giornata di gioco (una decina di partite, missioni, sfida del giorno) si guadagnano
// circa 150 crediti, cioè poco più di un pacchetto base. Platino e Leggendarie sono rare: servono tanti
// pacchetti, oppure i pacchetti Premium (cari) o i Jolly.
export const PACK_PRICE = 120;
// Probabilità che un pacchetto contenga anche un Jolly: una card scuderia a scelta
// di un pilota che stai completando.
export const JOLLY_CHANCE = 0.1;

// Probabilità di rarità per ogni card del pacchetto.
// I Pionieri escono solo dai pacchetti (non dal negozio né dal pacchetto Scuderia).
export const PACK_ODDS: [Rarity, number][] = [
  ['bronzo', 0.655],
  ['pioniere', 0.03],
  ['classica', 0.03],
  ['argento', 0.21],
  ['oro', 0.06],
  ['platino', 0.012], // ~1 pacchetto su 17
  ['leggendaria', 0.003], // ~1 pacchetto su 65
];

// Crediti ricevuti per un doppione e prezzo per comprare una card a scelta.
export const DUPLICATE_CREDITS: Record<Rarity, number> = { bronzo: 2, argento: 5, oro: 20, platino: 50, leggendaria: 80, pioniere: 15, classica: 15 };
export const CARD_PRICE: Record<Rarity, number> = { bronzo: 40, argento: 100, oro: 300, platino: 700, leggendaria: 1200, pioniere: 250, classica: 250 };

// Jolly di gara: prezzo al mercato e quanti se ne possono tenere per tipo.
export const BOOST_PRICE = 50;
export const BOOST_MAX = 3;
export const boostsOf = (p: Progress, k: JollyKind) => p.boosts?.[k] ?? 0;

// Compra un jolly di gara (null se mancano i crediti o ne hai già il massimo).
export function buyBoost(p: Progress, k: JollyKind): Progress | null {
  if (p.credits < BOOST_PRICE || boostsOf(p, k) >= BOOST_MAX) return null;
  return { ...p, credits: p.credits - BOOST_PRICE, boosts: { ...p.boosts, [k]: boostsOf(p, k) + 1 } };
}

// Usa un jolly di gara in partita (null se non ce l'hai).
export function spendBoost(p: Progress, k: JollyKind): Progress | null {
  if (boostsOf(p, k) <= 0) return null;
  return { ...p, boosts: { ...p.boosts, [k]: boostsOf(p, k) - 1 } };
}

export interface Progress {
  owned: Record<string, number>; // id card → copie ottenute (doppioni inclusi)
  deck: string[]; // mazzo in uso (copia dello slot attivo, per compatibilità)
  decks?: string[][]; // mazzi salvati, uno per slot (stile Clash Royale)
  activeDeck?: number; // slot in uso
  rankedDecks?: string[][]; // i 2 mazzi della Ranked (slot 4 e 5 nella pagina Mazzi), solo per la Ranked
  rankedActive?: number; // quale dei 2 si usa in Ranked (0 = mazzo 4, 1 = mazzo 5)
  credits: number;
  wins: number;
  losses: number;
  draws: number;
  packs: number; // pacchetti da aprire
  winsTowardPack: number;
  jolly: number; // Jolly da usare
  boosts?: Partial<Record<JollyKind, number>>; // jolly di gara (DRS, Safety Car), al massimo BOOST_MAX per tipo
  daily: DailyState; // sfida del giorno
  missions?: MissionsState; // missioni del giorno (generate al primo uso)
  store?: { date: string; cards: string[]; bought: string[] }; // card del giorno nel negozio
  firstWin?: string; // giorno dell'ultimo premio "prima vittoria del giorno"
  stats?: Partial<Stats>; // contatori per gli obiettivi di Play Giochi
  ranked?: { points: number; best: number }; // gara classificata: punti campionato e campionato più alto raggiunto
  referrals?: number; // amici portati con il codice invito (premiati)
  trade?: TradeState; // scambi tra amici: carte cedute e scambi di oggi
  news?: NewsState; // popup Novità visto ed evento inviti
  login?: LoginState; // premio giornaliero: ultimo giorno ritirato e giorno della serie
  ads?: AdState; // video con premio guardati oggi
  matchBonus?: MatchBonus; // monete dell'ultima gara, moltiplicabili con un video (vedi adReward.ts)
  updatedAt: number; // ultima modifica (ms), per capire quale copia è più recente tra dispositivo e cloud
}

// Contatori per gli obiettivi (vittorie, partite e collezione si ricavano dal resto dei progressi).
export interface Stats {
  packs: number; // pacchetti aperti
  jolly: number; // Jolly usati
  bought: number; // card comprate nel negozio
  missions: number; // missioni completate (premio ritirato)
  pvpWins: number; // sfide vinte contro altri giocatori
  flawless: number; // vittorie senza perdere round
  comeback: number; // vittorie dopo essere stati sotto di 2 round
  bronze: number; // vittorie con un mazzo di sole card Bronzo
  bestStreak: number; // miglior serie di sfide del giorno vinte
}

export const bumpStats = (p: Progress, delta: Partial<Stats>): Progress => {
  const stats = { ...p.stats };
  for (const [k, v] of Object.entries(delta) as [keyof Stats, number][]) stats[k] = (stats[k] ?? 0) + v;
  return { ...p, stats };
};

export function starterProgress(rng: Rng = Math.random): Progress {
  const starter = [
    ...shuffle(cardsOfRarity('bronzo'), rng).slice(0, 12),
    ...shuffle(cardsOfRarity('argento'), rng).slice(0, 3),
  ];
  const owned: Record<string, number> = {};
  for (const c of starter) owned[c.id] = 1;
  return {
    owned,
    deck: [],
    credits: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    packs: 1, // un pacchetto di benvenuto
    winsTowardPack: 0,
    jolly: 0,
    daily: emptyDaily(),
    updatedAt: 0,
  };
}

// card possedute che si possono giocare (i Pionieri si collezionano soltanto)
export const ownedCards = (p: Progress): Card[] =>
  Object.keys(p.owned)
    .map((id) => CARD_BY_ID.get(id))
    .filter((c): c is Card => !!c && !isCollectOnly(c));

// Mazzi salvati: 3 slot. Nella sfida tra amici (al meglio di 3) la partita N si gioca con il mazzo N.
export const DECK_SLOTS = 3;

export const deckSlots = (p: Progress): string[][] =>
  Array.from({ length: DECK_SLOTS }, (_, i) => p.decks?.[i] ?? (i === (p.activeDeck ?? 0) ? p.deck : []));

export const activeSlot = (p: Progress) => Math.min(DECK_SLOTS - 1, Math.max(0, p.activeDeck ?? 0));

const toCards = (p: Progress, ids: string[]) =>
  ids.map((id) => CARD_BY_ID.get(id)).filter((c): c is Card => !!c && !!p.owned[c.id]).slice(0, DECK_SIZE);

// Mazzo salvato in uno slot (di default quello in uso), limitato alle card ancora possedute.
export const savedDeck = (p: Progress, slot = activeSlot(p)): Card[] => toCards(p, deckSlots(p)[slot] ?? []);

// Salva i mazzi e lo slot in uso.
export function withDecks(p: Progress, decks: string[][], active: number): Progress {
  const clean = Array.from({ length: DECK_SLOTS }, (_, i) =>
    (Array.isArray(decks[i]) ? decks[i] : []).filter((id, j, all) => typeof id === 'string' && !!p.owned[id] && all.indexOf(id) === j).slice(0, DECK_SIZE),
  );
  const slot = Number.isInteger(active) ? Math.min(DECK_SLOTS - 1, Math.max(0, active)) : 0;
  return { ...p, decks: clean, activeDeck: slot, deck: clean[slot] };
}

// Mazzi della Ranked: 2 slot a parte (4 e 5 nella pagina Mazzi). Non contano nella regola
// «mazzi diversi» dei mazzi 1-3 e valgono solo in Ranked, con i limiti di rarità del campionato.
export const RANKED_SLOTS = 2;
export const rankedSlots = (p: Progress): string[][] => Array.from({ length: RANKED_SLOTS }, (_, i) => p.rankedDecks?.[i] ?? []);
export const rankedActiveSlot = (p: Progress) => Math.min(RANKED_SLOTS - 1, Math.max(0, p.rankedActive ?? 0));
export const savedRankedDeck = (p: Progress, slot = rankedActiveSlot(p)): Card[] => toCards(p, rankedSlots(p)[slot] ?? []);
// Salva i mazzi della Ranked e quale si usa.
export function withRankedDecks(p: Progress, decks: unknown, active: unknown): Progress {
  const list = Array.isArray(decks) ? decks : [];
  const clean = Array.from({ length: RANKED_SLOTS }, (_, i) =>
    (Array.isArray(list[i]) ? (list[i] as unknown[]) : [])
      .filter((id, j, all): id is string => typeof id === 'string' && !!p.owned[id] && all.indexOf(id) === j)
      .slice(0, DECK_SIZE),
  );
  const slot = Number.isInteger(active) ? Math.min(RANKED_SLOTS - 1, Math.max(0, active as number)) : rankedActiveSlot(p);
  return { ...p, rankedDecks: clean, rankedActive: slot };
}
// Il mazzo con cui si gioca in Ranked: quello scelto tra i 2 della Ranked; se non è ancora completo
// (salvataggi di prima, o mai aperto) si usa il mazzo in uso, come prima.
export function rankedDeckIds(p: Progress): string[] {
  const own = savedRankedDeck(p);
  return own.length === DECK_SIZE ? own.map((c) => c.id) : deckSlots(p)[activeSlot(p)];
}

export const rankedDeck = (p: Progress): Card[] => toCards(p, rankedDeckIds(p));

// Oro ammesse nei mazzi del giocatore: dipende dal suo campionato (più si sale, più Oro)
export const maxOroOf = (p: Pick<Progress, 'ranked'>) => LEAGUE_MAX_ORO[leagueOf(p.ranked?.points ?? 0)];
// Mazzi fuori dalla Ranked (allenamento contro Mastro, sfide tra amici): Oro libere,
// al massimo 2 tra Platino e Leggendaria (di cui al massimo 1 Leggendaria).
export const FREE_CAPS = { oro: DECK_SIZE, top: MAX_TOP };
// Limiti della Ranked, che dipendono dal campionato: Oro ammesse e Platino+Leggendaria ammesse
export const deckCapsOf = (p: Pick<Progress, 'ranked'>) => {
  const l = leagueOf(p.ranked?.points ?? 0);
  return { oro: LEAGUE_MAX_ORO[l], top: LEAGUE_MAX_TOP[l] };
};

// I 3 mazzi della sfida tra amici, solo se sono tutti completi e validi.
export function seriesDecks(p: Progress): Card[][] | null {
  const decks = deckSlots(p).map((ids) => toCards(p, ids));
  const caps = FREE_CAPS;
  return decks.every((d) => d.length === DECK_SIZE && !deckProblems(d, undefined, caps).length) && !decksProblems(decks).length ? decks : null;
}

// I mazzi salvati, come card (solo quelle ancora possedute).
export const savedDecks = (p: Progress): Card[][] => deckSlots(p).map((ids) => toCards(p, ids));

// Gli altri mazzi salvati, per controllare che il mazzo `slot` resti diverso da loro.
export const otherDecks = (p: Progress, slot: number): Card[][] => savedDecks(p).filter((_, i) => i !== slot);

// Completa i 3 mazzi salvati con card della collezione (per la sfida tra amici).
export const autoFillDecks = (p: Progress, rng: Rng = Math.random): Card[][] => fillDecks(ownedCards(p), savedDecks(p), rng, FREE_CAPS);

// Completa il mazzo con card casuali della collezione, rispettando i limiti di rarità.
export function autoFillDeck(p: Progress, deck: Card[], rng: Rng = Math.random, others: Card[][] = [], caps: DeckCaps = FREE_CAPS): Card[] {
  return fillDeck(ownedCards(p), deck, undefined, rng, false, others, false, caps);
}

function rollRarity(rng: Rng): Rarity {
  let r = rng();
  for (const [rarity, odds] of PACK_ODDS) {
    if (r < odds) return rarity;
    r -= odds;
  }
  return 'bronzo';
}

export function drawPack(rng: Rng = Math.random): Card[] {
  const cards: Card[] = [];
  for (let i = 0; i < PACK_SIZE; i++) {
    let rarity = rollRarity(rng);
    // l'ultima card del pacchetto è almeno Argento
    if (i === PACK_SIZE - 1 && rarity === 'bronzo') rarity = 'argento';
    let pool = cardsOfRarity(rarity).filter((c) => !cards.includes(c));
    // catalogo senza card di questa rarità (es. Pionieri non ancora pubblicati): si prende un Bronzo
    if (!pool.length) pool = cardsOfRarity('bronzo').filter((c) => !cards.includes(c));
    cards.push(pool[Math.floor(rng() * pool.length)]);
  }
  return cards;
}

export interface AddResult {
  card: Card;
  duplicate: boolean;
  credits: number;
}

export interface UnlockResult {
  progress: Progress;
  added: AddResult[];
  unlockedCareers: Card[];
  jolly?: boolean; // il pacchetto conteneva un Jolly
}

// Aggiunge card alla collezione: i doppioni diventano crediti,
// e completare tutte le scuderie di un pilota sblocca la sua Carriera.
export function addCards(p: Progress, cards: Card[]): UnlockResult {
  const owned = { ...p.owned };
  let credits = p.credits;
  const added: AddResult[] = [];
  for (const card of cards) {
    const duplicate = !!owned[card.id];
    owned[card.id] = (owned[card.id] || 0) + 1;
    const gain = duplicate ? DUPLICATE_CREDITS[card.rarity] : 0;
    credits += gain;
    added.push({ card, duplicate, credits: gain });
  }
  const unlockedCareers: Card[] = [];
  for (const driverId of new Set(cards.map((c) => c.driver.id))) {
    const career = careerCardOf(driverId);
    if (!career || owned[career.id]) continue;
    if (teamCardsOfDriver(driverId).every((c) => owned[c.id])) {
      owned[career.id] = 1;
      unlockedCareers.push(career);
    }
  }
  return { progress: { ...p, owned, credits }, added, unlockedCareers };
}

export function openPack(p: Progress, rng: Rng = Math.random): UnlockResult | null {
  if (p.packs <= 0) return null;
  const res = addCards(bumpStats({ ...p, packs: p.packs - 1 }, { packs: 1 }), drawPack(rng));
  const jolly = rng() < JOLLY_CHANCE;
  return jolly ? { ...res, jolly, progress: { ...res.progress, jolly: res.progress.jolly + 1 } } : res;
}

// Card che un Jolly può prendere: le card scuderia mancanti dei piloti di cui hai già
// almeno una card scuderia (cioè quelli che stai completando).
export function jollyTargets(p: Progress): { driverId: string; owned: number; total: number; missing: Card[] }[] {
  const started = new Set(
    Object.keys(p.owned)
      .map((id) => CARD_BY_ID.get(id))
      .filter((c): c is Card => !!c && c.kind === 'team')
      .map((c) => c.driver.id),
  );
  return [...started]
    .map((driverId) => {
      const teams = teamCardsOfDriver(driverId);
      const missing = teams.filter((c) => !p.owned[c.id]);
      return { driverId, owned: teams.length - missing.length, total: teams.length, missing };
    })
    .filter((t) => t.missing.length > 0 && careerCardOf(t.driverId))
    .sort((a, b) => a.missing.length - b.missing.length || b.total - a.total);
}

export function spendJolly(p: Progress, card: Card): UnlockResult | null {
  if (p.jolly <= 0 || p.owned[card.id] || card.kind !== 'team') return null;
  if (!jollyTargets(p).some((t) => t.missing.includes(card))) return null;
  return addCards(bumpStats({ ...p, jolly: p.jolly - 1 }, { jolly: 1 }), [card]);
}

export function buyPack(p: Progress): Progress | null {
  if (p.credits < PACK_PRICE) return null;
  return { ...p, credits: p.credits - PACK_PRICE, packs: p.packs + 1 };
}

export function buyCard(p: Progress, card: Card): UnlockResult | null {
  const price = CARD_PRICE[card.rarity];
  if (p.owned[card.id] || p.credits < price) return null;
  return addCards({ ...p, credits: p.credits - price }, [card]);
}

export function recordMatch(p: Progress, outcome: 'player' | 'cpu' | 'draw'): { progress: Progress; packEarned: boolean } {
  if (outcome !== 'player') {
    return {
      progress: outcome === 'cpu' ? { ...p, losses: p.losses + 1 } : { ...p, draws: p.draws + 1 },
      packEarned: false,
    };
  }
  const toward = p.winsTowardPack + 1;
  const packEarned = toward >= WINS_PER_PACK;
  return {
    progress: {
      ...p,
      wins: p.wins + 1,
      winsTowardPack: packEarned ? 0 : toward,
      packs: p.packs + (packEarned ? 1 : 0),
    },
    packEarned,
  };
}

export const collectionSize = (p: Progress) => Object.keys(p.owned).length;
export const TOTAL_CARDS = ALL_CARDS.length;

const STORAGE_KEY = 'f1-card-battle:v1';

export function loadProgress(): Progress | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return normalizeProgress(JSON.parse(raw));
  } catch {
    return null;
  }
}

// Rende valido un salvataggio (locale o dal cloud) anche se creato da una versione precedente.
export function normalizeProgress(raw: Partial<Progress>): Progress {
  const base = starterProgress();
  const p = { ...base, ...raw, owned: raw.owned ?? {}, deck: raw.deck ?? [] };
  // card non più presenti dopo un aggiornamento dei dati: diventano la card d'epoca dello stesso pilota
  // (es. una scuderia degli anni '70 prima del 1973 → la sua Classica), altrimenti si scartano
  const owned: Record<string, number> = {};
  for (const [id, n] of Object.entries(p.owned)) {
    const driver = id.split('__')[0];
    const to = CARD_BY_ID.has(id) ? id : [`${driver}__classic`, `${driver}__pioneer`].find((x) => CARD_BY_ID.has(x));
    if (to) owned[to] = (owned[to] ?? 0) + n;
  }
  p.owned = owned;
  p.deck = p.deck.filter((id) => CARD_BY_ID.has(id));
  if (Array.isArray(p.decks)) p.decks = p.decks.map((d) => (Array.isArray(d) ? d.filter((id) => CARD_BY_ID.has(id)) : []));
  if (Array.isArray(p.rankedDecks)) p.rankedDecks = p.rankedDecks.map((d) => (Array.isArray(d) ? d.filter((id) => CARD_BY_ID.has(id)) : []));
  else delete p.rankedDecks;
  p.jolly ??= 0;
  if (p.boosts && typeof p.boosts === 'object') {
    const b: Partial<Record<JollyKind, number>> = {};
    for (const k of JOLLY_KINDS) {
      const n = Math.floor(Number(p.boosts[k]) || 0);
      if (n > 0) b[k] = Math.min(BOOST_MAX, n);
    }
    p.boosts = b;
  } else delete p.boosts;
  if (p.ranked && typeof p.ranked === 'object') {
    const points = Math.max(0, Math.floor(Number(p.ranked.points) || 0));
    p.ranked = { points, best: Math.max(0, Math.min(7, Math.floor(Number(p.ranked.best) || 0))) };
  } else delete p.ranked;
  p.daily ??= emptyDaily();
  p.updatedAt ??= 0;
  return p;
}

// Nessuna partita giocata e nessun pacchetto aperto: è la collezione iniziale di un ospite.
export const isUntouched = (p: Progress) =>
  p.wins + p.losses + p.draws === 0 && p.packs >= 1 && p.credits === 0 && p.jolly === 0 && collectionSize(p) <= 15;

// Unisce due progressioni (es. quella da ospite sul dispositivo e quella dell'account) senza perdere
// card: per ogni valore tiene il massimo, così nessuno dei due perde nulla e non si duplica niente.
export function mergeProgress(account: Progress, device: Progress): Progress {
  const owned = { ...account.owned };
  for (const [id, n] of Object.entries(device.owned)) owned[id] = Math.max(owned[id] ?? 0, n);
  return {
    owned,
    deck: account.deck.length ? account.deck : device.deck,
    decks: account.decks ?? device.decks,
    activeDeck: account.decks ? account.activeDeck : device.activeDeck,
    rankedDecks: account.rankedDecks ?? device.rankedDecks,
    rankedActive: account.rankedDecks ? account.rankedActive : device.rankedActive,
    credits: Math.max(account.credits, device.credits),
    wins: Math.max(account.wins, device.wins),
    losses: Math.max(account.losses, device.losses),
    draws: Math.max(account.draws, device.draws),
    packs: Math.max(account.packs, device.packs),
    winsTowardPack: Math.max(account.winsTowardPack, device.winsTowardPack),
    jolly: Math.max(account.jolly, device.jolly),
    ...(account.boosts || device.boosts
      ? { boosts: Object.fromEntries(JOLLY_KINDS.map((k) => [k, Math.max(account.boosts?.[k] ?? 0, device.boosts?.[k] ?? 0)])) }
      : {}),
    // sfida e missioni: vale la copia del giorno più recente (a parità, quella dell'account)
    daily: device.daily.date > account.daily.date ? device.daily : account.daily,
    missions: (device.missions?.date ?? '') > (account.missions?.date ?? '') ? device.missions : account.missions,
    store: (device.store?.date ?? '') > (account.store?.date ?? '') ? device.store : account.store,
    firstWin: (device.firstWin ?? '') > (account.firstWin ?? '') ? device.firstWin : account.firstWin,
    stats: mergeStats(account.stats, device.stats),
    // punti campionato e inviti esistono solo sul server (mai dal telefono)
    ...(account.ranked ? { ranked: account.ranked } : {}),
    ...(account.referrals ? { referrals: account.referrals } : {}),
    updatedAt: Date.now(),
  };
}

function mergeStats(a: Partial<Stats> = {}, b: Partial<Stats> = {}): Partial<Stats> | undefined {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof Stats)[];
  return keys.length ? Object.fromEntries(keys.map((k) => [k, Math.max(a[k] ?? 0, b[k] ?? 0)])) : undefined;
}

export function saveProgress(p: Progress) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    // salvataggio non disponibile (es. navigazione privata): si gioca comunque
  }
}

export function resetProgress() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignora */
  }
}
