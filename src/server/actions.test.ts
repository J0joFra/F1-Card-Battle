import { describe, expect, it } from 'vitest';
import { ALL_CARDS, CARD_BY_ID, STATS } from '../game/cards';
import { PACK_TYPES, storePrice, teamOfDay } from '../game/shop';
import { FREE_CAPS, deckCapsOf, maxOroOf, normalizeProgress, starterProgress, withDecks, type Progress } from '../game/collection';
import { autoFillDeck, autoFillDecks, rankedDeckIds, savedDecks, withRankedDecks } from '../game/collection';
import { dailyChallenge, dailyLoanDeck, seededRng, themeMode, themePool } from '../game/daily';
import { deckProblems, decksProblems } from '../game/deckRules';
import { hashRecoveryCode, usernameOf } from '../game/profile';
import { FIRST_WIN_CREDITS, MATCH_CREDITS, PACK_PRICE } from '../game/collection';
import { CLASSIC, fillDeck } from '../game/deckRules';
import { PVP_REVEAL_MS, PVP_TURN_MS, handle, type AccountRow, type Ctx, type GameRequest, type MatchRecord, type PvpRecord, type QueueRow, type Store, type TradeRecord, type SupportRequestRow, type OfferRecord } from './actions';
import { EVENT_CREDITS, EVENT_PACKS, NEWS_ID } from '../game/news';
import { BOT_AFTER_MS, LEAGUE_MAX_ORO, RANKED_BOT_POINTS, RANKED_FORFEIT, firstLeader, LEAGUES, MAX_REFERRALS, PROMOTION_REWARD, RANKED_POINTS, REFERRAL_PACKS, applyRanked, leagueOf } from '../game/ranked';

const AVATAR = { skin: 2, hair: 3, hairColor: 1, eyes: 0, eyeColor: 1, brows: 0, mouth: 0, beard: 4, glasses: 0, suit: 0 };
const NEW_PROFILE = { nickname: 'Joaquim', avatar: { ...AVATAR }, favorite: 'lewis-hamilton' };

// database finto in memoria, con gli stessi controlli di versione di quello vero; più utenti
function memoryDb() {
  const profiles = new Map<string, { progress: Progress; version: number }>();
  const matches = new Map<string, MatchRecord>();
  const pvps = new Map<string, { rec: PvpRecord; rev: number }>();
  const seen = new Map<string, number>();
  const names = new Map<string, string | null>();
  const friendships = new Set<string>(); // "a|b"
  const friendTimes = new Map<string, number>(); // "a|b" → da quando sono amici (ms)
  const trades = new Map<string, TradeRecord>();
  let tradeSeq = 0;
  const offers = new Map<string, OfferRecord>();
  let offerSeq = 0;
  const adViews = new Map<string, { at: number; by: string | null }>(); // video confermati da Google (codice → chi l'ha usato)
  // dati del profilo (nickname, avatar…), codici di recupero e profili del vecchio accesso con Google
  const accounts = new Map<string, AccountRow & { recoveryHash: string | null; legacy: number | null }>();
  const links = new Map<string, string>(); // dispositivo → account (accesso con username e codice)
  const playGames = new Map<string, string>(); // giocatore Play Giochi → account
  const support = new Map<string, SupportRequestRow & { device: string }>(); // richieste di aiuto per il codice
  // gara classificata: coda; inviti: codice e chi ha invitato chi
  const queue = new Map<string, Omit<QueueRow, 'user'> & { joinedAt: number; seenAt: number }>();
  const inviteCodes = new Map<string, string>(); // account → codice
  const invitedBy = new Map<string, string>();
  let conflictsToSimulate = 0;
  // l'account di un dispositivo: quello a cui ha fatto l'accesso, oppure il suo (seguendo gli spostamenti)
  const accountOf = (device: string) => {
    let id = links.get(device) ?? device;
    for (let i = 0; i < 5 && accounts.get(id)?.movedTo; i++) id = accounts.get(id)!.movedTo!;
    return id;
  };
  const as = (device: string, name: string | null = device): Store => {
    const id = accountOf(device);
    names.set(id, names.get(id) ?? name);
    return storeOf(id, device, name);
  };
  const storeOf = (id: string, device: string, name: string | null): Store => ({
    me: { id, name },
    device,
    async invitesForMe() {
      return [...pvps].filter(([, m]) => m.rec.invitee === id && m.rec.status === 'waiting').map(([pid, m]) => structuredClone({ id: pid, rec: m.rec }));
    },
    async touch(now) {
      seen.set(id, now);
    },
    async rankedPairCount(a, b, since) {
      return [...pvps.values()].filter(({ rec }) => rec.ranked && rec.status === 'finished' && rec.createdAt >= since && ((rec.host === a && rec.guest === b) || (rec.host === b && rec.guest === a))).length;
    },
    async rankedRanks(ids) {
      // classifica come il database: coppe decrescenti, solo chi ne ha almeno una, primi 100
      const board = [...profiles.entries()]
        .map(([pid, r]) => ({ pid, pts: normalizeProgress(r.progress).ranked?.points ?? 0 }))
        .filter((x) => x.pts > 0 && accounts.get(x.pid)?.nickname)
        .sort((a, b) => b.pts - a.pts)
        .slice(0, 100);
      return Object.fromEntries(board.map((x, i) => [x.pid, i + 1]).filter(([pid]) => ids.includes(pid as string)));
    },
    async countOnline(since) {
      return [...seen.values()].filter((t) => t >= since).length;
    },
    async claimAdView(nonce) {
      const v = adViews.get(nonce);
      if (!v || v.by || v.at < Date.now() - 3_600_000) return false;
      v.by = id;
      return true;
    },
    async getAccount(uid = id) {
      if (!profiles.has(uid)) return null;
      const a = accounts.get(uid);
      return { nickname: a?.nickname ?? null, avatar: a?.avatar ?? null, favorite: a?.favorite ?? null, movedTo: a?.movedTo ?? null };
    },
    async nicknameTaken(nickname) {
      return [...accounts].some(([k, a]) => k !== id && !a.movedTo && !!a.nickname && usernameOf(a.nickname) === usernameOf(nickname));
    },
    async createProfile(row) {
      if (profiles.has(id) || [...accounts.values()].some((a) => !a.movedTo && a.nickname?.toLowerCase() === row.nickname.toLowerCase())) return false;
      profiles.set(id, { progress: row.progress, version: 1 });
      accounts.set(id, { nickname: row.nickname, avatar: row.avatar, favorite: row.favorite, movedTo: null, recoveryHash: row.recoveryHash, legacy: null });
      names.set(id, row.nickname);
      return true;
    },
    async updateAccount(fields) {
      const a = accounts.get(id) ?? { nickname: null, avatar: null, favorite: null, movedTo: null, recoveryHash: null, legacy: null };
      accounts.set(id, { ...a, ...fields });
      if (fields.nickname) names.set(id, fields.nickname);
    },
    async deleteAccount() {
      // anche le copie da cui l'account è stato recuperato
      const chain = new Set([id]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const [k, a] of accounts) if (a.movedTo && chain.has(a.movedTo) && !chain.has(k)) chain.add(k), (grew = true);
      }
      for (const k of chain) {
        profiles.delete(k);
        accounts.delete(k);
        names.delete(k);
      }
      for (const f of [...friendships]) if (f.split('|').some((x) => chain.has(x))) friendships.delete(f);
      for (const [d, a] of [...links]) if (chain.has(a)) links.delete(d);
      for (const [pl, a] of [...playGames]) if (chain.has(a)) playGames.delete(pl);
    },
    async findByRecovery(hash) {
      const hit = [...accounts].find(([, a]) => !a.movedTo && a.recoveryHash === hash);
      return hit ? { id: hit[0], nickname: hit[1].nickname } : null;
    },
    async isAdmin() {
      return id === 'admin';
    },
    devAccounts() {
      return ['admin'];
    },
    playerTags() {
      return { bruno: 'pro' as const };
    },
    async rankedTop() {
      return [...profiles.entries()]
        .map(([pid, r]) => ({ pid, pts: normalizeProgress(r.progress).ranked?.points ?? 0 }))
        .filter((x) => x.pts > 0 && accounts.get(x.pid)?.nickname)
        .sort((a, b) => b.pts - a.pts)
        .slice(0, 100)
        .map((x, i) => ({ id: x.pid, rank: i + 1, points: x.pts, name: names.get(x.pid) ?? null, avatar: null, lastSeen: seen.get(x.pid) ?? null }));
    },
    async adminPlayers(since) {
      return [...seen.entries()]
        .filter(([, t]) => t >= since)
        .map(([pid, t]) => {
          const p = normalizeProgress(profiles.get(pid)?.progress ?? {});
          return {
            id: pid,
            nickname: accounts.get(pid)?.nickname ?? null,
            username: null,
            lastSeen: t,
            points: p.ranked?.points ?? 0,
            wins: p.wins,
            losses: p.losses,
            cards: Object.keys(p.owned).length,
            status: queue.has(pid) ? ('queue' as const) : null,
          };
        });
    },
    async findByUsername(username) {
      const hit = [...accounts].find(([, a]) => !a.movedTo && !!a.nickname && usernameOf(a.nickname) === username);
      return hit ? { id: hit[0], nickname: hit[1].nickname } : null;
    },
    async setRecoveryHash(account, hash) {
      const a = accounts.get(account);
      if (a) accounts.set(account, { ...a, recoveryHash: hash });
    },
    async createSupportRequest(row) {
      if ([...support.values()].some((r) => r.device === device)) return false;
      const id = `sr-${support.size + 1}`;
      support.set(id, { ...row, id, createdAt: support.size, device });
      return true;
    },
    async listSupportRequests() {
      return [...support.values()].map(({ device: _d, ...r }) => r);
    },
    async takeSupportRequest(rid) {
      const r = support.get(rid);
      if (!r) return null;
      support.delete(rid);
      const { device: _d, ...row } = r;
      return row;
    },
    async linkDevice(account) {
      if (account && account !== device) links.set(device, account);
      else links.delete(device);
    },
    // nei test il "codice" Play Giochi è pg:<id del giocatore>
    async playGamesPlayer(code) {
      return code.startsWith('pg:') ? code.slice(3) : null;
    },
    async findByPlayGames(player) {
      return playGames.get(player) ?? null;
    },
    async setPlayGames(player) {
      if (!playGames.has(player)) playGames.set(player, id);
    },
    async listFriends() {
      return [...friendships].filter((f) => f.startsWith(`${id}|`)).map((f) => {
        const fid = f.split('|')[1];
        return { id: fid, name: names.get(fid) ?? null, lastSeen: seen.get(fid) ?? null };
      });
    },
    async isFriend(other) {
      return friendships.has(`${id}|${other}`);
    },
    async addFriend(other) {
      friendships.add(`${id}|${other}`);
      friendships.add(`${other}|${id}`);
      for (const k of [`${id}|${other}`, `${other}|${id}`]) if (!friendTimes.has(k)) friendTimes.set(k, Date.now());
    },
    async friendSince(other) {
      return friendships.has(`${id}|${other}`) ? (friendTimes.get(`${id}|${other}`) ?? 0) : null;
    },
    async createTrade(row) {
      const tid = `t${++tradeSeq}`;
      trades.set(tid, { ...row, id: tid, status: 'pending', createdAt: Date.now() });
      return tid;
    },
    async pendingTrades() {
      return [...trades.values()].filter((t) => t.status === 'pending' && (t.from === id || t.to === id)).map((t) => structuredClone(t));
    },
    async getTrade(tid) {
      const t = trades.get(tid);
      return t ? structuredClone(t) : null;
    },
    async closeTrade(tid, status) {
      const t = trades.get(tid);
      if (!t || t.status !== 'pending') return false;
      t.status = status;
      return true;
    },
    async completeTrade(tid, a, b) {
      const t = trades.get(tid);
      if (!t || t.status !== 'pending') return false;
      if (profiles.get(a.uid)?.version !== a.version || profiles.get(b.uid)?.version !== b.version) return false;
      profiles.set(a.uid, { progress: structuredClone(a.progress), version: a.version + 1 });
      profiles.set(b.uid, { progress: structuredClone(b.progress), version: b.version + 1 });
      t.status = 'accepted';
      return true;
    },
    async createOffer(row) {
      const oid = `o${++offerSeq}`;
      offers.set(oid, { ...row, id: oid, status: 'open', createdAt: Date.now(), taker: null, got: null });
      return oid;
    },
    async openOffers(since, limit) {
      return [...offers.values()].filter((o) => o.status === 'open' && o.createdAt >= since).reverse().slice(0, limit).map((o) => structuredClone(o));
    },
    async myOffers(since) {
      return [...offers.values()].filter((o) => (o.owner === id || o.taker === id) && o.createdAt >= since).map((o) => structuredClone(o));
    },
    async getOffer(oid) {
      const o = offers.get(oid);
      return o ? structuredClone(o) : null;
    },
    async closeOffer(oid) {
      const o = offers.get(oid);
      if (!o || o.status !== 'open') return false;
      o.status = 'cancelled';
      return true;
    },
    async playerNames(ids) {
      return Object.fromEntries(ids.map((x) => [x, { name: names.get(x) ?? null, avatar: null }]));
    },
    async completeOffer(oid, got, a, b) {
      const o = offers.get(oid);
      if (!o || o.status !== 'open' || o.owner !== a.uid) return false;
      if (profiles.get(a.uid)?.version !== a.version || profiles.get(b.uid)?.version !== b.version) return false;
      profiles.set(a.uid, { progress: structuredClone(a.progress), version: a.version + 1 });
      profiles.set(b.uid, { progress: structuredClone(b.progress), version: b.version + 1 });
      Object.assign(o, { status: 'done', taker: b.uid, got });
      return true;
    },
    async removeFriend(other) {
      friendships.delete(`${id}|${other}`);
      friendships.delete(`${other}|${id}`);
    },
    async getProfile(uid = id) {
      const p = profiles.get(uid);
      return p ? structuredClone(p) : null;
    },
    async putProfile(progress, prev, uid = id) {
      const cur = profiles.get(uid);
      if (conflictsToSimulate > 0 && cur) {
        conflictsToSimulate--;
        profiles.set(uid, { progress: { ...cur.progress }, version: cur.version + 1 }); // "un'altra richiesta" ha scritto
        return false;
      }
      if (prev === null) {
        if (cur) return false;
        profiles.set(uid, { progress, version: 1 });
        return true;
      }
      if (!cur || cur.version !== prev) return false;
      profiles.set(uid, { progress, version: prev + 1 });
      return true;
    },
    async getMatch(mid) {
      const m = matches.get(mid);
      return m ? structuredClone(m) : null;
    },
    async createMatch(rec) {
      const mid = `m${matches.size + 1}`;
      matches.set(mid, structuredClone(rec));
      return mid;
    },
    async updateMatch(mid, rec, expectedRound) {
      const m = matches.get(mid);
      if (!m || m.state.round !== expectedRound) return false;
      matches.set(mid, structuredClone(rec));
      return true;
    },
    async getPvp(pid) {
      const m = pvps.get(pid);
      return m ? structuredClone(m) : null;
    },
    async findPvpByCode(code) {
      for (const [pid, m] of pvps) if (m.rec.code === code && m.rec.status === 'waiting') return structuredClone({ id: pid, ...m });
      return null;
    },
    async createPvp(rec) {
      for (const m of pvps.values()) if (m.rec.code === rec.code && m.rec.status === 'waiting') return null;
      const pid = `p${pvps.size + 1}`;
      pvps.set(pid, { rec: structuredClone(rec), rev: 0 });
      return pid;
    },
    async queueJoin(row, now) {
      const joinedAt = queue.get(id)?.joinedAt ?? now;
      queue.set(id, { ...structuredClone(row), joinedAt, seenAt: now });
      return { joinedAt };
    },
    async queueTouch(now) {
      const q = queue.get(id);
      if (!q) return null;
      q.seenAt = now;
      const { seenAt: _s, ...row } = q;
      return structuredClone(row);
    },
    async queueLeave() {
      return queue.delete(id);
    },
    async queueClaim(points, lo, hi, freshSince) {
      if (!queue.has(id)) return null;
      const hit = [...queue]
        .filter(([u, q]) => u !== id && q.points >= lo && q.points <= hi && q.seenAt >= freshSince)
        .sort(([, a], [, b]) => Math.abs(a.points - points) - Math.abs(b.points - points) || a.joinedAt - b.joinedAt)[0];
      if (!hit) return null;
      queue.delete(hit[0]);
      queue.delete(id);
      const { joinedAt: _j, seenAt: _s, ...row } = hit[1];
      return { user: hit[0], ...structuredClone(row) };
    },
    async queueCount(freshSince) {
      return [...queue.values()].filter((q) => q.seenAt >= freshSince).length;
    },
    async activeRanked() {
      const hit = [...pvps].reverse().find(([, m]) => m.rec.ranked && m.rec.status === 'playing' && (m.rec.host === id || m.rec.guest === id));
      return hit ? structuredClone({ id: hit[0], rec: hit[1].rec }) : null;
    },
    async getInviteCode() {
      return inviteCodes.get(id) ?? null;
    },
    async setInviteCode(code) {
      if ([...inviteCodes.values()].includes(code) || inviteCodes.has(id)) return false;
      inviteCodes.set(id, code);
      return true;
    },
    async findByInviteCode(code) {
      return [...inviteCodes].find(([, c]) => c === code)?.[0] ?? null;
    },
    async invitedByOf(uid) {
      return invitedBy.get(uid) ?? null;
    },
    async setInvitedBy(inviter) {
      if (invitedBy.has(id)) return false;
      invitedBy.set(id, inviter);
      return true;
    },
    async updatePvp(pid, rec, rev) {
      const m = pvps.get(pid);
      if (!m || m.rev !== rev) return false;
      pvps.set(pid, { rec: structuredClone(rec), rev: rev + 1 });
      return true;
    },
  });
  return {
    as,
    links,
    profiles,
    accounts,
    friendships,
    friendTimes,
    trades,
    offers,
    adViews,
    pvps,
    queue,
    invitedBy,
    simulateConflicts(n: number) {
      conflictsToSimulate = n;
    },
  };
}

function memoryStore(initial?: Progress, version = 1) {
  const db = memoryDb();
  if (initial) db.profiles.set('me', { progress: initial, version });
  return {
    store: db.as('me'),
    get profile() {
      return db.profiles.get('me') ?? null;
    },
    simulateConflicts: db.simulateConflicts,
    adViews: db.adViews,
  };
}

const ctx: Ctx = { today: '2026-10-16', rng: seededRng('test') };
const call = (s: Store, r: GameRequest) => handle(r, s, ctx);
const deckIds = (p: Progress) => autoFillDeck(p, [], seededRng('deck')).map((c) => c.id);

describe('server: profilo', () => {
  it('primo accesso: senza profilo il server chiede di crearlo; poi mazzo iniziale', async () => {
    const db = memoryStore();
    const first = await call(db.store, { action: 'sync' });
    expect(first.needsProfile).toBe(true);
    expect(db.profile).toBeNull();
    const { progress, profile, recoveryCode } = await call(db.store, { action: 'profile_create', ...NEW_PROFILE });
    expect(Object.keys(progress!.owned)).toHaveLength(15);
    expect(profile).toEqual({ nickname: 'Joaquim', avatar: AVATAR, favorite: 'lewis-hamilton' });
    expect(recoveryCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect((await call(db.store, { action: 'sync' })).profile!.nickname).toBe('Joaquim');
  });

  it('primo accesso: i progressi del dispositivo vengono importati solo se plausibili', async () => {
    const guest = { ...starterProgress(seededRng('g')), credits: 120, wins: 7 };
    const ok = await call(memoryStore().store, { action: 'profile_create', ...NEW_PROFILE, guest });
    expect(ok.progress!.credits).toBe(120);
    const cheat = { ...guest, credits: 999999, owned: Object.fromEntries(ALL_CARDS.map((c) => [c.id, 1])) };
    const res = await call(memoryStore().store, { action: 'profile_create', ...NEW_PROFILE, guest: cheat });
    expect(res.progress!.credits).toBe(0);
    expect(Object.keys(res.progress!.owned)).toHaveLength(15);
  });

  it('passaggio dalla vecchia app (versione 0): un\'ultima unione con i dati del telefono, poi basta', async () => {
    const online = { ...starterProgress(seededRng('a')), credits: 5, wins: 2 };
    const db = memoryStore(online, 0);
    const phone = { ...online, credits: 60, wins: 4 };
    const res = await call(db.store, { action: 'sync', guest: phone });
    expect(res.progress!.credits).toBe(60);
    expect(res.progress!.wins).toBe(4);
    expect(db.profile!.version).toBe(1);
    const again = await call(db.store, { action: 'sync', guest: { ...phone, credits: 999 } });
    expect(again.progress!.credits).toBe(60); // dalla seconda volta il telefono non conta più
  });

  it('se il profilo esiste già, i dati del dispositivo vengono ignorati', async () => {
    const db = memoryStore({ ...starterProgress(seededRng('a')), credits: 5 });
    const res = await call(db.store, { action: 'sync', guest: { credits: 900 } });
    expect(res.progress!.credits).toBe(5);
  });
});

describe('server: collezione', () => {
  it('apre un pacchetto solo se ce ne sono', async () => {
    const db = memoryStore({ ...starterProgress(seededRng('a')), packs: 1 });
    const res = await call(db.store, { action: 'open_pack' });
    expect(res.pack!.added).toHaveLength(5);
    expect(res.progress!.packs).toBe(0);
    await expect(call(db.store, { action: 'open_pack' })).rejects.toThrow('no_packs');
  });

  it('acquisti: servono i crediti, e le card devono esistere', async () => {
    const db = memoryStore({ ...starterProgress(seededRng('a')), credits: 10 });
    await expect(call(db.store, { action: 'buy_pack' })).rejects.toThrow('not_enough_credits');
    await expect(call(db.store, { action: 'buy_pack', kind: 'premium', date: '2026-10-16' })).rejects.toThrow('not_enough_credits');
    await expect(call(db.store, { action: 'buy_store', card: 'card-inventata', date: '2026-10-16' })).rejects.toThrow('unknown_card');
  });

  it('pacchetti Premium (niente Bronzo) e Scuderia (solo la scuderia del giorno): si aprono subito', async () => {
    const db = memoryStore({ ...starterProgress(seededRng('a')), credits: 1000 });
    const prem = await call(db.store, { action: 'buy_pack', kind: 'premium', date: '2026-10-16' });
    expect(prem.pack!.added).toHaveLength(PACK_TYPES.premium.size);
    expect(prem.pack!.added.every((a) => CARD_BY_ID.get(a.card)!.rarity !== 'bronzo')).toBe(true);
    expect(prem.progress!.credits).toBe(1000 - PACK_TYPES.premium.price + prem.pack!.added.reduce((n, a) => n + a.credits, 0));
    const team = await call(db.store, { action: 'buy_pack', kind: 'team', date: '2026-10-16' });
    const teamId = teamOfDay('2026-10-16').id;
    expect(team.pack!.added).toHaveLength(PACK_TYPES.team.size);
    expect(team.pack!.added.every((a) => CARD_BY_ID.get(a.card)!.team.id === teamId)).toBe(true);
  });

  it('negozio: 6 card del giorno, fisse per tutto il giorno, comprabili una volta', async () => {
    const db = memoryStore({ ...starterProgress(seededRng('a')), credits: 500 });
    const first = await call(db.store, { action: 'store', date: '2026-10-16' });
    const cards = first.progress!.store!.cards;
    expect(cards).toHaveLength(6);
    expect(cards.every((id) => !first.progress!.owned[id] && CARD_BY_ID.get(id)!.kind === 'team')).toBe(true);
    // la stessa giornata: stesse card
    expect((await call(db.store, { action: 'store', date: '2026-10-16' })).progress!.store!.cards).toEqual(cards);
    const card = CARD_BY_ID.get(cards[0])!;
    const res = await call(db.store, { action: 'buy_store', card: card.id, date: '2026-10-16' });
    expect(res.progress!.owned[card.id]).toBe(1);
    expect(res.progress!.credits).toBe(500 - storePrice(card));
    await expect(call(db.store, { action: 'buy_store', card: card.id, date: '2026-10-16' })).rejects.toThrow('cannot_buy');
    // una card che non è nel negozio di oggi non si compra
    const notInStore = ALL_CARDS.find((c) => c.kind === 'team' && !cards.includes(c.id) && !res.progress!.owned[c.id])!;
    await expect(call(db.store, { action: 'buy_store', card: notInStore.id, date: '2026-10-16' })).rejects.toThrow('cannot_buy');
    // il giorno dopo il negozio cambia
    const next = await call(db.store, { action: 'store', date: '2026-10-17' });
    expect(next.progress!.store!.date).toBe('2026-10-17');
    expect(next.progress!.store!.bought).toEqual([]);
    await expect(call(db.store, { action: 'store', date: '2026-10-20' })).rejects.toThrow('bad_date');
  });

  it('missione: il premio si ritira solo se completata, una volta', async () => {
    const db = memoryStore({ ...starterProgress(seededRng('a')), packs: 1 });
    await call(db.store, { action: 'open_pack' }); // genera le missioni e fa avanzare "apri un pacchetto"
    const missions = db.profile!.progress.missions!;
    const ready = missions.list.findIndex((m) => m.progress >= m.mission.target);
    const notReady = missions.list.findIndex((m) => m.progress < m.mission.target);
    await expect(call(db.store, { action: 'claim_mission', index: notReady, date: '2026-10-16' })).rejects.toThrow('mission_not_ready');
    if (ready >= 0) {
      const before = db.profile!.progress.credits;
      const res = await call(db.store, { action: 'claim_mission', index: ready, date: '2026-10-16' });
      expect(res.progress!.credits).toBe(before + res.credits!);
      await expect(call(db.store, { action: 'claim_mission', index: ready, date: '2026-10-16' })).rejects.toThrow('mission_not_ready');
    }
  });

  it('richieste contemporanee: riprova e non perde modifiche', async () => {
    const db = memoryStore({ ...starterProgress(seededRng('a')), credits: PACK_PRICE + 60 });
    db.simulateConflicts(2);
    const res = await call(db.store, { action: 'buy_pack' });
    expect(res.progress!.credits).toBe(60);
    expect(db.profile!.progress.packs).toBe(2);
  });
});

describe('server: partita', () => {
  it('mazzo non valido o con card non possedute: rifiutato', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    const notMine = ALL_CARDS.filter((c) => !p.owned[c.id] && c.rarity === 'bronzo').slice(0, 7).map((c) => c.id);
    await expect(call(db.store, { action: 'match_start', deck: notMine, daily: false, date: '2026-10-16' })).rejects.toThrow('bad_deck');
    const ids = deckIds(p);
    await expect(call(db.store, { action: 'match_start', deck: [ids[0], ...ids.slice(0, 6)], daily: false, date: '2026-10-16' })).rejects.toThrow('bad_deck');
    await expect(call(db.store, { action: 'match_start', deck: ids, daily: false, date: '2020-01-01' })).rejects.toThrow('bad_date');
  });

  it('partita completa giocata sul server: il telefono non vede le carte CPU future, premi alla fine', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    const start = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: '2026-10-16' });
    expect(start.view!.current).toBeTruthy();
    expect(JSON.stringify(start.view)).not.toContain('cpu":["'); // nessun mazzo CPU nella risposta
    let view = start.view!;
    while (!view.outcome) {
      const stat = view.chooser === 'player' ? STATS.find((s) => !view.usedStats.includes(s.key))!.key : undefined;
      const res = await call(db.store, { action: 'match_play', match: start.match!, stat });
      view = res.view!;
      if (view.outcome) {
        expect(res.rewards).toBeDefined();
        const prog = db.profile!.progress;
        expect(prog.wins + prog.losses + prog.draws).toBe(1);
      }
    }
    expect(view.history).toHaveLength(STATS.length);
    await expect(call(db.store, { action: 'match_play', match: start.match!, stat: 'gare' })).rejects.toThrow('match_finished');
  });

  it('metrica già usata o mancante: rifiutata', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    const start = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: '2026-10-16' });
    await expect(call(db.store, { action: 'match_play', match: start.match! })).rejects.toThrow('bad_stat');
    const r1 = await call(db.store, { action: 'match_play', match: start.match!, stat: 'gare' });
    if (r1.view!.chooser === 'player')
      await expect(call(db.store, { action: 'match_play', match: start.match!, stat: 'gare' })).rejects.toThrow('bad_stat');
  });

  it('partita contro la CPU giocata fino in fondo: crediti anche se perdi, bonus alla prima vittoria del giorno', async () => {
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const p = starterProgress(seededRng(seed));
      const db = memoryStore(p);
      const start = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: '2026-10-16' });
      let view = start.view!;
      let res;
      while (!view.outcome) {
        const stat = view.chooser === 'player' ? STATS.find((s) => !view.usedStats.includes(s.key))!.key : undefined;
        res = await call(db.store, { action: 'match_play', match: start.match!, stat });
        view = res.view!;
      }
      const won = view.outcome === 'player';
      expect(res!.rewards!.firstWin).toBe(won);
      expect(res!.rewards!.credits).toBe(MATCH_CREDITS[view.outcome!] + (won ? FIRST_WIN_CREDITS : 0));
      expect(db.profile!.progress.credits).toBe(p.credits + res!.rewards!.credits);
    }
  });

  it('abbandonare una partita contro la CPU non dà crediti', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    const start = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: '2026-10-16' });
    await call(db.store, { action: 'match_quit', match: start.match! });
    expect(db.profile!.progress.credits).toBe(p.credits);
  });

  it('sfida del giorno con il mazzo in prestito: il mazzo lo decide il server', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    const loan = dailyLoanDeck(dailyChallenge('2026-10-16'));
    // le card mandate dal telefono non contano: il server usa il suo mazzo in prestito
    const start = await call(db.store, { action: 'match_start', deck: [], daily: true, date: '2026-10-16', loan: true, mode: CLASSIC });
    expect(loan.map((c) => c.id)).toContain(start.view!.current);
    expect(db.profile!.progress.daily.date).toBe('2026-10-16');
  });

  it('mazzo in prestito: sempre 7 card valide del tema', () => {
    for (let i = 0; i < 120; i++) {
      const date = `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`;
      const ch = dailyChallenge(date);
      const loan = dailyLoanDeck(ch);
      expect(loan).toHaveLength(7);
      expect(deckProblems(loan, themeMode(ch.theme))).toEqual([]);
    }
  });

  it('sfida del giorno: una sola al giorno, anche abbandonandola', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    const start = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: true, date: '2026-10-16' });
    await call(db.store, { action: 'match_quit', match: start.match! });
    await expect(call(db.store, { action: 'match_start', deck: deckIds(p), daily: true, date: '2026-10-16' })).rejects.toThrow('daily_played');
  });
});

describe('server: account senza Google (nickname, avatar, pilota preferito)', () => {
  // due vecchi profili del login con Google (Joaquim e Claudia, amici), ciascuno con un codice creato apposta
  async function legacyDb() {
    const db = memoryDb();
    const joaquim = { ...starterProgress(seededRng('j')), credits: 19, wins: 65 };
    const claudia = { ...starterProgress(seededRng('c')), credits: 147, wins: 163 };
    db.profiles.set('google-j', { progress: joaquim, version: 279 });
    db.profiles.set('google-c', { progress: claudia, version: 454 });
    const blank = { nickname: null, avatar: null, favorite: null, movedTo: null, legacy: null };
    db.accounts.set('google-j', { ...blank, recoveryHash: await hashRecoveryCode('JOAQ-UIM1-2345') });
    db.accounts.set('google-c', { ...blank, recoveryHash: await hashRecoveryCode('CLAU-DIA6-7899') });
    db.friendships.add('google-j|google-c').add('google-c|google-j');
    return { db, joaquim, claudia };
  }

  it('le carte del vecchio accesso con Google si riprendono con il loro codice; poi si completa il profilo', async () => {
    const { db, joaquim, claudia } = await legacyDb();
    // un account nuovo senza codice non prende le carte di nessuno
    const stranger = await call(db.as('anon-x'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Marco' });
    expect(stranger.progress!.wins).toBe(0);
    // Joaquim accede con il suo codice (senza nickname basta il codice): il telefono si collega al suo account
    const jo = await call(db.as('anon-j'), { action: 'login', username: 'qualsiasi', code: 'joaq-uim1-2345' });
    expect(jo.account).toBe('google-j');
    expect(jo.progress!.wins).toBe(joaquim.wins);
    expect(Object.keys(jo.progress!.owned).sort()).toEqual(Object.keys(joaquim.owned).sort());
    expect(jo.needsProfile).toBe(true);
    const done = await call(db.as('anon-j'), { action: 'profile_update', nickname: 'Big Eis', avatar: { ...AVATAR }, favorite: 'charles-leclerc' });
    expect(done.profile!.nickname).toBe('Big Eis');
    expect((await call(db.as('anon-j'), { action: 'sync' })).needsProfile).toBe(false);
    // ora serve anche lo username giusto (il nickname minuscolo con _), e il codice resta lo stesso
    await expect(call(db.as('web-j'), { action: 'login', username: 'joaquim', code: 'JOAQ-UIM1-2345' })).rejects.toThrow('bad_login');
    const web = await call(db.as('web-j'), { action: 'login', username: ' Big_EIS ', code: 'JOAQ-UIM1-2345' });
    expect(web.progress!.wins).toBe(joaquim.wins);
    // Claudia con il suo (app vecchia: "recupera" con il solo codice, che non cambia)
    const cl = await call(db.as('anon-c'), { action: 'profile_create', recover: 'CLAU-DIA6-7899' });
    expect(cl.progress!.credits).toBe(claudia.credits);
    expect(cl.recoveryCode).toBe('CLAU-DIA6-7899');
    // gli amici restano quelli: le carte non si spostano, cambiano solo i dispositivi collegati
    expect(db.friendships).toEqual(new Set(['google-j|google-c', 'google-c|google-j']));
    expect((await call(db.as('anon-j'), { action: 'friends' })).friends!.map((f) => f.id)).toEqual(['google-c']);
    // uscita: il dispositivo torna senza account
    await call(db.as('web-j'), { action: 'logout' });
    expect((await call(db.as('web-j'), { action: 'sync' })).needsProfile).toBe(true);
    await expect(call(db.as('anon-j'), { action: 'recovery_new' })).rejects.toThrow('code_permanent');
  });

  it('nickname unico (senza distinguere maiuscole), valido; avatar e pilota controllati', async () => {
    const db = memoryDb();
    await call(db.as('a'), { action: 'profile_create', ...NEW_PROFILE });
    await expect(call(db.as('b'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'joaquim' })).rejects.toThrow('nickname_taken');
    await expect(call(db.as('b'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'x' })).rejects.toThrow('bad_nickname');
    await expect(call(db.as('b'), { action: 'profile_create', ...NEW_PROFILE, nickname: '<script>' })).rejects.toThrow('bad_nickname');
    await expect(
      call(db.as('b'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Bea', avatar: { ...AVATAR, hair: 99 } }),
    ).rejects.toThrow('bad_avatar');
    const ok = await call(db.as('b'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Bea', favorite: 'nessuno' });
    expect(ok.profile!.favorite).toBeNull();
    await expect(call(db.as('b'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Bea2' })).rejects.toThrow('has_profile');
  });

  it('modifica del profilo e accesso da un altro telefono con username e codice', async () => {
    const db = memoryDb();
    const created = await call(db.as('phone-1'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Big Eis' });
    await expect(call(db.as('x'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'big_eis' })).rejects.toThrow('nickname_taken');
    const upd = await call(db.as('phone-1'), { action: 'profile_update', nickname: 'Jojo F1', favorite: 'ayrton-senna' });
    expect(upd.profile).toEqual({ nickname: 'Jojo F1', avatar: AVATAR, favorite: 'ayrton-senna' });
    await expect(call(db.as('phone-2'), { action: 'login', username: 'jojo_f1', code: 'AAAA-BBBB-CCCC' })).rejects.toThrow('bad_login');
    // lo username segue il nickname: quello vecchio non vale più
    await expect(call(db.as('phone-2'), { action: 'login', username: 'big_eis', code: created.recoveryCode! })).rejects.toThrow('bad_login');
    // il codice si può scrivere anche minuscolo e senza trattini
    const code = created.recoveryCode!.toLowerCase().replace(/-/g, '');
    const back = await call(db.as('phone-2'), { action: 'login', username: 'Jojo F1', code });
    expect(back.profile!.nickname).toBe('Jojo F1');
    // stesso account su due telefoni: quello che fa uno si vede sull'altro
    await call(db.as('phone-2'), { action: 'set_decks', decks: [[], [], []], active: 2 });
    expect((await call(db.as('phone-1'), { action: 'sync' })).progress!.activeDeck).toBe(2);
    // il codice non cambia mai: vale ancora anche da un terzo telefono
    await call(db.as('phone-3'), { action: 'login', username: 'jojo_f1', code: created.recoveryCode! });
  });

  it('codice dimenticato: solo l\'amministratore ne crea uno nuovo, e il vecchio non vale più', async () => {
    const db = memoryDb();
    const old = await call(db.as('phone-c'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Claudia' });
    await call(db.as('admin'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Big Eis' });
    expect((await call(db.as('admin'), { action: 'sync' })).admin).toBe(true);
    expect((await call(db.as('phone-c'), { action: 'sync' })).admin).toBeUndefined();
    await expect(call(db.as('phone-c'), { action: 'admin_reset_code', username: 'big_eis' })).rejects.toThrow('forbidden');
    await expect(call(db.as('admin'), { action: 'admin_reset_code', username: 'nessuno' })).rejects.toThrow('no_account');
    const reset = await call(db.as('admin'), { action: 'admin_reset_code', username: ' Claudia ' });
    expect(reset.target).toBe('Claudia');
    expect(reset.recoveryCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    await expect(call(db.as('phone-new'), { action: 'login', username: 'claudia', code: old.recoveryCode! })).rejects.toThrow('bad_login');
    const back = await call(db.as('phone-new'), { action: 'login', username: 'claudia', code: reset.recoveryCode! });
    expect(back.profile!.nickname).toBe('Claudia');
  });

  it('richiesta di aiuto: il giocatore risponde alle domande, l\'amministratore confronta e approva', async () => {
    const db = memoryDb();
    await call(db.as('phone-c'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Claudia', favorite: 'ayrton-senna' });
    const senna = 'ayrton-senna__career';
    db.profiles.get('phone-c')!.progress.owned[senna] = 1;
    await call(db.as('admin'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Big Eis' });
    const answers = { favorite: 'ayrton-senna', card: 'Senna carriera', wins: 3, avatar: 'capelli lunghi', note: '' };
    // risposte e email controllate; una sola richiesta in attesa per telefono
    await expect(call(db.as('new-phone'), { action: 'support_request', username: 'claudia', email: 'non-una-mail', answers })).rejects.toThrow('bad_email');
    await expect(call(db.as('new-phone'), { action: 'support_request', username: 'claudia', email: 'c@mail.it', answers: { favorite: null, card: '', wins: null, avatar: '', note: '' } })).rejects.toThrow('support_empty');
    await call(db.as('new-phone'), { action: 'support_request', username: ' Claudia ', email: 'c@mail.it', answers });
    await expect(call(db.as('new-phone'), { action: 'support_request', username: 'claudia', email: 'c@mail.it', answers })).rejects.toThrow('support_pending');
    // solo l'amministratore vede le richieste, con i dati veri dell'account accanto
    await expect(call(db.as('phone-c'), { action: 'support_list' })).rejects.toThrow('forbidden');
    const [req] = (await call(db.as('admin'), { action: 'support_list' })).supportRequests!;
    expect(req.username).toBe('claudia');
    expect(req.account!.favorite).toBe('ayrton-senna');
    expect(req.account!.rareCards[0]).toMatchObject({ id: senna, match: true });
    // approvata: nuovo codice e l'email a cui mandarlo; la richiesta sparisce
    const ok = await call(db.as('admin'), { action: 'support_resolve', id: req.id, approve: true });
    expect(ok.email).toBe('c@mail.it');
    expect(ok.username).toBe('claudia');
    expect((await call(db.as('admin'), { action: 'support_list' })).supportRequests).toEqual([]);
    expect((await call(db.as('new-phone'), { action: 'login', username: 'claudia', code: ok.recoveryCode! })).profile!.nickname).toBe('Claudia');
    // una richiesta rifiutata non cambia il codice
    await call(db.as('other'), { action: 'support_request', username: 'claudia', email: 'x@mail.it', answers });
    const [bad] = (await call(db.as('admin'), { action: 'support_list' })).supportRequests!;
    const no = await call(db.as('admin'), { action: 'support_resolve', id: bad.id, approve: false });
    expect(no.recoveryCode).toBeUndefined();
    await call(db.as('third'), { action: 'login', username: 'claudia', code: ok.recoveryCode! });
  });
});

describe('server: sfida tra amici (al meglio di 3)', () => {
  // profilo con i 3 mazzi salvati e validi
  const ready = (seed: string) => {
    const p = starterProgress(seededRng(seed));
    const decks = autoFillDecks(p, seededRng(seed)).map((d) => d.map((c) => c.id));
    return withDecks(p, decks, 0);
  };

  function setup() {
    const db = memoryDb();
    db.profiles.set('anna', { progress: ready('host'), version: 1 });
    db.profiles.set('bruno', { progress: ready('guest'), version: 1 });
    let clock = 1_000_000;
    const c: Ctx = { today: '2026-10-16', rng: seededRng('pvp'), now: () => clock };
    return { db, anna: db.as('anna', 'Anna'), bruno: db.as('bruno', 'Bruno'), c, tick: (ms: number) => (clock += ms) };
  }

  async function startPvp() {
    const t = setup();
    const created = await handle({ action: 'pvp_create', date: '2026-10-16' }, t.anna, t.c);
    expect(created.pvp!.code).toMatch(/^[A-Z2-9]{6}$/);
    const joined = await handle({ action: 'pvp_join', code: created.pvp!.code.toLowerCase(), date: '2026-10-16' }, t.bruno, t.c);
    return { ...t, id: created.pvp!.id, joined };
  }

  // gioca fino alla fine della partita `game` (sceglie sempre la prima metrica libera)
  async function playGame(t: Awaited<ReturnType<typeof startPvp>>, game: number) {
    const players = { anna: t.anna, bruno: t.bruno };
    for (;;) {
      const va = (await handle({ action: 'pvp_state', match: t.id, game }, t.anna, t.c)).view!;
      if (va.outcome) return va;
      // Strategica: tutti e due scelgono la prima carta in segreto, chi guida anche la prima metrica libera
      for (const who of ['anna', 'bruno'] as const) {
        const v = (await handle({ action: 'pvp_state', match: t.id, game }, players[who], t.c)).view!;
        const stat = v.chooser === 'player' ? STATS.find((s) => !v.usedStats.includes(s.key))!.key : undefined;
        await handle({ action: 'pvp_play', match: t.id, game, card: 0, ...(stat ? { stat } : {}) }, players[who], t.c);
        if (who === 'anna') await expect(handle({ action: 'pvp_play', match: t.id, game, card: 0 }, t.anna, t.c)).rejects.toThrow('not_your_turn');
      }
    }
  }

  it('servono 3 mazzi pronti', async () => {
    const t = setup();
    t.db.profiles.set('carla', { progress: starterProgress(seededRng('c')), version: 1 });
    await expect(handle({ action: 'pvp_create', date: '2026-10-16' }, t.db.as('carla'), t.c)).rejects.toThrow('decks_not_ready');
  });

  it('codice: non puoi entrare nella tua sfida, e un codice sbagliato o scaduto è rifiutato', async () => {
    const t = setup();
    const created = await handle({ action: 'pvp_create', date: '2026-10-16' }, t.anna, t.c);
    await expect(handle({ action: 'pvp_join', code: created.pvp!.code, date: '2026-10-16' }, t.anna, t.c)).rejects.toThrow('own_match');
    await expect(handle({ action: 'pvp_join', code: 'ZZZZZZ', date: '2026-10-16' }, t.bruno, t.c)).rejects.toThrow('bad_code');
    t.tick(16 * 60_000);
    await expect(handle({ action: 'pvp_join', code: created.pvp!.code, date: '2026-10-16' }, t.bruno, t.c)).rejects.toThrow('bad_code');
  });

  it('serie completa: vince chi arriva a 2 partite, ogni partita con il suo mazzo; premi solo alla fine', async () => {
    const t = await startPvp();
    const annaDecks = t.db.profiles.get('anna')!.progress.decks!;
    let game = 0;
    for (;;) {
      const view = await playGame(t, game);
      const ra = await handle({ action: 'pvp_state', match: t.id, game }, t.anna, t.c);
      const rb = await handle({ action: 'pvp_state', match: t.id, game }, t.bruno, t.c);
      expect(ra.pvp!.results[game]).toBe(view.outcome);
      // Bruno vede lo stesso esito, a parti invertite
      expect(rb.pvp!.results[game]).toBe(view.outcome === 'draw' ? 'draw' : view.outcome === 'player' ? 'cpu' : 'player');
      // le card di Anna in questa partita vengono dal suo mazzo N
      expect(view.history.every((h) => annaDecks[game].includes(h.player))).toBe(true);
      if (ra.pvp!.status === 'finished') break;
      expect(ra.rewards).toBeUndefined();
      game++;
      expect(ra.pvp!.game).toBe(game);
    }
    const ra = await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c);
    const rb = await handle({ action: 'pvp_state', match: t.id }, t.bruno, t.c);
    const wins = ra.pvp!.results.filter((r) => r === 'player').length;
    const losses = ra.pvp!.results.filter((r) => r === 'cpu').length;
    expect(ra.pvp!.results.length).toBeLessThanOrEqual(3);
    expect(wins >= 2 || losses >= 2 || ra.pvp!.results.length === 3).toBe(true);
    const expected = { player: 10, draw: 5, cpu: 0 } as const;
    // più il premio della prima vittoria del giorno, per chi vince
    const bonus = (r: typeof ra) => (r.rewards!.firstWin ? FIRST_WIN_CREDITS : 0);
    expect(ra.rewards!.credits).toBe(expected[ra.pvp!.seriesOutcome!] + bonus(ra));
    expect(rb.rewards!.credits).toBe(expected[rb.pvp!.seriesOutcome!] + bonus(rb));
    const pa = t.db.profiles.get('anna')!.progress;
    expect(pa.wins + pa.losses + pa.draws).toBe(1); // la serie conta come una partita
  });

  it('evento inviti: dopo il popup Novità, una serie finita con un amico invitato vale 50 crediti e 2 pacchetti', async () => {
    const play = async (t: Awaited<ReturnType<typeof startPvp>>) => {
      for (let game = 0; ; game++) {
        await playGame(t, game);
        if ((await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c)).pvp!.status === 'finished') break;
      }
      return (await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c)).rewards!;
    };
    // senza popup visto: niente premio anche se Bruno è stato invitato da Anna
    const t1 = await startPvp();
    t1.db.invitedBy.set('bruno', 'anna');
    expect((await play(t1)).invite).toBeUndefined();
    // popup visto: l'evento parte, la serie con l'invitato vale il premio (una volta sola per amico)
    const t = await startPvp();
    t.db.invitedBy.set('bruno', 'anna');
    const seen = await handle({ action: 'news_seen', id: NEWS_ID }, t.anna, t.c);
    expect(seen.progress!.news).toMatchObject({ seen: NEWS_ID, event: { until: expect.any(Number), got: [] } });
    const before = t.db.profiles.get('anna')!.progress;
    const r = await play(t);
    expect(r.invite).toEqual({ credits: EVENT_CREDITS, packs: EVENT_PACKS });
    const after = t.db.profiles.get('anna')!.progress;
    expect(after.packs - before.packs).toBeGreaterThanOrEqual(EVENT_PACKS);
    expect(after.news!.event!.got).toEqual(['bruno']);
    // Bruno non ha invitato Anna: a lui niente premio dell'evento
    expect((await handle({ action: 'pvp_state', match: t.id }, t.bruno, t.c)).rewards!.invite).toBeUndefined();
    // rivedere il popup non fa ripartire l'evento
    await handle({ action: 'news_seen', id: NEWS_ID }, t.anna, t.c);
    expect(t.db.profiles.get('anna')!.progress.news!.event!.until).toBe(after.news!.event!.until);
  });

  it('etichette speciali: visibili all\'avversario; il messaggio personale si segna letto solo per chi ha l\'etichetta', async () => {
    const t = await startPvp();
    expect((await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c)).pvp!.opponentTag).toBe('pro');
    expect((await handle({ action: 'pvp_state', match: t.id }, t.bruno, t.c)).pvp!.opponentTag).toBeUndefined();
    await expect(handle({ action: 'shout_seen' }, t.anna, t.c)).rejects.toThrow('bad_request');
    const r = await handle({ action: 'shout_seen' }, t.bruno, t.c);
    expect(r.progress!.news!.shout).toBe('pro');
  });

  it('Strategica anche tra amici: mano di 3 carte; allo scadere del tempo il server gioca per chi non ha scelto', async () => {
    const t = await startPvp();
    const before = (await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c)).view!;
    expect(before.hand).toHaveLength(3);
    t.tick(PVP_TURN_MS - 1000);
    expect((await handle({ action: 'pvp_state', match: t.id }, t.bruno, t.c)).view!.round).toBe(0);
    t.tick(2000);
    const after = (await handle({ action: 'pvp_state', match: t.id }, t.bruno, t.c)).view!;
    expect(after.round).toBe(1);
    expect(after.history).toHaveLength(1);
  });

  it('nella Strategica il tempo lo gestisce il server: «passa» non si usa', async () => {
    const t = await startPvp();
    for (const s of [t.anna, t.bruno]) await expect(handle({ action: 'pvp_pass', match: t.id, game: 0 }, s, t.c)).rejects.toThrow('not_your_turn');
  });

  it('dopo una mossa i due telefoni sanno da quanto è stata fatta, e il turno dopo parte a fine rivelazione', async () => {
    const t = await startPvp();
    const first = (await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c)).view!;
    const [leader, follower] = first.chooser === 'player' ? [t.anna, t.bruno] : [t.bruno, t.anna];
    await handle({ action: 'pvp_play', match: t.id, game: 0, card: 0 }, follower, t.c);
    const moved = await handle({ action: 'pvp_play', match: t.id, game: 0, card: 0, stat: STATS[0].key }, leader, t.c);
    expect(moved.pvp!.sinceMove).toBe(0);
    t.tick(1200);
    const other = await handle({ action: 'pvp_state', match: t.id }, follower, t.c);
    expect(other.pvp!.sinceMove).toBe(1200);
    // il tempo del turno successivo comprende la rivelazione: non scade prima
    t.tick(PVP_REVEAL_MS + PVP_TURN_MS - 2000);
    expect((await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c)).view!.round).toBe(1);
  });

  it('chi abbandona perde la serie', async () => {
    const t = await startPvp();
    await handle({ action: 'pvp_quit', match: t.id }, t.bruno, t.c);
    const ra = await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c);
    expect(ra.pvp!.opponentLeft).toBe(true);
    expect(ra.pvp!.seriesOutcome).toBe('player');
    expect(ra.view!.outcome).toBe('player');
    expect(t.db.profiles.get('anna')!.progress.wins).toBe(1);
    expect(t.db.profiles.get('bruno')!.progress.losses).toBe(1);
  });

  it('giocatori online: chi ha fatto un ping negli ultimi 75 secondi', async () => {
    const t = await startPvp();
    // Anna e Bruno sono appena entrati in partita (pvp_join/create aggiornano "visto adesso" se fanno un ping)
    expect((await handle({ action: 'ping' }, t.anna, t.c)).online).toBeGreaterThanOrEqual(1);
    const both = (await handle({ action: 'ping' }, t.bruno, t.c)).online;
    expect(both).toBe(2);
    t.tick(2 * 60_000);
    expect((await handle({ action: 'ping' }, t.anna, t.c)).online).toBe(1); // Bruno non si fa vivo da 2 minuti
  });

  it('gli estranei non vedono la sfida', async () => {
    const t = await startPvp();
    await expect(handle({ action: 'pvp_state', match: t.id }, t.db.as('carla'), t.c)).rejects.toThrow('no_match');
  });

  it('amici: si aggiunge chi hai sfidato, si vede chi è online e lo si invita direttamente', async () => {
    const t = await startPvp();
    await handle({ action: 'pvp_quit', match: t.id }, t.bruno, t.c);
    expect((await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c)).pvp!.opponentIsFriend).toBe(false);
    await handle({ action: 'friend_add', match: t.id }, t.anna, t.c);
    expect((await handle({ action: 'pvp_state', match: t.id }, t.anna, t.c)).pvp!.opponentIsFriend).toBe(true);
    // amicizia reciproca; online se visto da poco
    await handle({ action: 'ping' }, t.bruno, t.c);
    let list = (await handle({ action: 'friends' }, t.anna, t.c)).friends!;
    expect(list).toEqual([{ id: 'bruno', name: 'Bruno', avatar: null, online: true, tag: 'pro' }]);
    expect((await handle({ action: 'friends' }, t.bruno, t.c)).friends![0].id).toBe('anna');
    t.tick(2 * 60_000);
    list = (await handle({ action: 'friends' }, t.anna, t.c)).friends!;
    expect(list[0].online).toBe(false);
    // invito diretto: Bruno lo vede con il ping e accetta
    const inv = await handle({ action: 'pvp_create', date: '2026-10-16', invite: 'bruno' }, t.anna, t.c);
    const ping = await handle({ action: 'ping' }, t.bruno, t.c);
    expect(ping.invites).toEqual([{ id: inv.pvp!.id, from: 'Anna' }]);
    const acc = await handle({ action: 'pvp_accept', match: inv.pvp!.id, date: '2026-10-16' }, t.bruno, t.c);
    expect(acc.pvp!.status).toBe('playing');
    // non si invita chi non è amico; rifiutare annulla
    await expect(handle({ action: 'pvp_create', date: '2026-10-16', invite: 'carla' }, t.anna, t.c)).rejects.toThrow('not_friend');
    const inv2 = await handle({ action: 'pvp_create', date: '2026-10-16', invite: 'bruno' }, t.anna, t.c);
    await handle({ action: 'pvp_decline', match: inv2.pvp!.id }, t.bruno, t.c);
    expect((await handle({ action: 'pvp_state', match: inv2.pvp!.id }, t.anna, t.c)).pvp!.status).toBe('cancelled');
    await handle({ action: 'friend_remove', friend: 'bruno' }, t.anna, t.c);
    expect((await handle({ action: 'friends' }, t.bruno, t.c)).friends).toEqual([]);
  });
});

describe('server: mazzi salvati', () => {
  it('salva i 3 mazzi (solo card possedute) e lo slot in uso', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    const ids = deckIds(p);
    const res = await call(db.store, { action: 'set_decks', decks: [ids, ['card-inventata', ids[0]], []], active: 1 });
    expect(res.progress!.decks).toEqual([ids, [ids[0]], []]);
    expect(res.progress!.activeDeck).toBe(1);
    expect(res.progress!.deck).toEqual([ids[0]]);
  });
});

describe('server: modalità di partita', () => {
  // collezione con tutte le card adatte alla modalità (e qualcuna in più)
  const owning = (cards: typeof ALL_CARDS): Progress => ({
    ...starterProgress(seededRng('m')),
    owned: Object.fromEntries(cards.map((c) => [c.id, 1])),
  });
  const ofRarity = (r: string) => ALL_CARDS.filter((c) => c.rarity === r);

  it('solo una rarità: 7 Oro vanno bene, la CPU gioca con card della stessa rarità', async () => {
    const oro = ofRarity('oro');
    const db = memoryStore(owning([...oro, ...ofRarity('bronzo').slice(0, 7)]));
    const deck = oro.slice(0, 7).map((c) => c.id);
    const start = await call(db.store, { action: 'match_start', deck, daily: false, date: '2026-10-16', mode: { kind: 'rarity', rarity: 'oro' } });
    const rec = (await db.store.getMatch(start.match!))!;
    expect(rec.state.cpu.every((id) => CARD_BY_ID.get(id)!.rarity === 'oro')).toBe(true);
    // il mazzo a tema non sostituisce i mazzi salvati
    expect(db.profile!.progress.decks?.flat() ?? []).not.toContain(deck[0]);
    const mixed = [...deck.slice(0, 6), ofRarity('bronzo')[0].id];
    await expect(
      call(db.store, { action: 'match_start', deck: mixed, daily: false, date: '2026-10-16', mode: { kind: 'rarity', rarity: 'oro' } }),
    ).rejects.toThrow('bad_deck');
  });

  it('nazionalità e annata: solo card adatte, modalità sconosciute rifiutate', async () => {
    const it = ALL_CARDS.filter((c) => c.driver.country === 'IT' && c.rarity === 'bronzo');
    const db = memoryStore(owning([...it, ...ofRarity('bronzo').slice(0, 20)]));
    const deck = it.slice(0, 7).map((c) => c.id);
    const start = await call(db.store, { action: 'match_start', deck, daily: false, date: '2026-10-16', mode: { kind: 'nation', country: 'IT' } });
    const rec = (await db.store.getMatch(start.match!))!;
    expect(rec.state.cpu.every((id) => CARD_BY_ID.get(id)!.driver.country === 'IT')).toBe(true);
    await expect(
      call(db.store, { action: 'match_start', deck, daily: false, date: '2026-10-16', mode: { kind: 'nation', country: 'XX' } }),
    ).rejects.toThrow('bad_mode');
    await expect(
      call(db.store, { action: 'match_start', deck, daily: false, date: '2026-10-16', mode: { kind: 'team', team: 'ferrari' } }),
    ).rejects.toThrow('bad_mode');
  });

  it('sfida del giorno: con l\'app nuova il mazzo deve rispettare il tema', async () => {
    const date = '2026-10-16';
    const theme = dailyChallenge(date).theme;
    const pool = themePool(theme);
    const db = memoryStore(owning([...pool, ...ofRarity('bronzo').slice(0, 30)]));
    const off = ofRarity('bronzo').filter((c) => !pool.includes(c)).slice(0, 7).map((c) => c.id);
    await expect(call(db.store, { action: 'match_start', deck: off, daily: true, date, mode: CLASSIC })).rejects.toThrow('bad_deck');
    const p = db.profile!.progress;
    const deck = fillDeck(pool.filter((c) => p.owned[c.id]), [], themeMode(theme), Math.random, false, [], false, deckCapsOf(p)).map((c) => c.id);
    expect(deck).toHaveLength(7);
    await call(db.store, { action: 'match_start', deck, daily: true, date, mode: CLASSIC });
  });
});

describe('server: mazzi diversi ed eliminazione account', () => {
  it('i 3 mazzi devono restare diversi; si accettano i passi che sistemano mazzi già troppo simili', async () => {
    const db = memoryDb();
    const p = starterProgress(seededRng('decks'));
    db.profiles.set('me', { progress: p, version: 1 });
    const me = db.as('me');
    const good = autoFillDecks(p, seededRng('fill')).map((d) => d.map((c) => c.id));
    expect(decksProblems(savedDecks(withDecks(p, good, 0)))).toEqual([]);
    const same = [good[0], good[0], []];
    await expect(call(me, { action: 'set_decks', decks: same, active: 0 })).rejects.toThrow('decks_similar');
    await call(me, { action: 'set_decks', decks: good, active: 0 });
    // i mazzi 4 e 5 (solo Ranked) non contano nella regola: possono essere uguali ai mazzi 1-3
    const saved = await call(me, { action: 'set_decks', decks: good, active: 1, ranked: [good[0], good[0]], rankedActive: 1 });
    expect(saved.progress!.rankedDecks).toEqual([good[0], good[0]]);
    expect(saved.progress!.rankedActive).toBe(1);
    expect(saved.progress!.activeDeck).toBe(1);
    expect(rankedDeckIds(saved.progress!)).toEqual(good[0]);
    // senza mazzi della Ranked completi si usa il mazzo in uso (app vecchie)
    expect(rankedDeckIds(withRankedDecks(saved.progress!, [[], []], 0))).toEqual(good[1]);
    // mazzi vecchi troppo simili (salvati prima della regola): togliere card è permesso anche se non basta ancora
    db.profiles.set('me', { progress: withDecks(p, [good[0], good[0], good[0]], 0), version: 2 });
    await call(me, { action: 'set_decks', decks: [good[0], good[0].slice(0, 3), good[0]], active: 0 });
    // i mazzi vecchi si possono ancora giocare (l'app aggiornata chiede prima di sistemarli)…
    await call(me, { action: 'match_start', deck: good[0], daily: false, slot: 0, date: ctx.today, mode: CLASSIC });
    // …ma una partita non può rendere i mazzi più simili
    db.profiles.set('me', { progress: withDecks(p, good, 0), version: 9 });
    await expect(
      call(me, { action: 'match_start', deck: good[1], daily: false, slot: 0, date: ctx.today, mode: CLASSIC }),
    ).rejects.toThrow('decks_similar');
  });

  it('eliminazione: sparisce l’account con i dispositivi collegati, gli altri restano', async () => {
    const db = memoryDb();
    const created = await call(db.as('phone-1'), { action: 'profile_create', ...NEW_PROFILE });
    await call(db.as('phone-2'), { action: 'login', username: 'joaquim', code: created.recoveryCode! });
    await call(db.as('claudia'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Claudia' });
    db.friendships.add('phone-1|claudia').add('claudia|phone-1');
    await expect(call(db.as('phone-2'), { action: 'account_delete' } as unknown as GameRequest)).rejects.toThrow('bad_request');
    expect((await call(db.as('phone-2'), { action: 'account_delete', confirm: true })).deleted).toBe(true);
    expect(db.profiles.has('phone-1')).toBe(false);
    expect(db.profiles.has('phone-2')).toBe(false);
    expect(db.profiles.has('claudia')).toBe(true);
    expect([...db.friendships]).toEqual([]);
    expect((await call(db.as('phone-2'), { action: 'sync' })).needsProfile).toBe(true);
    // il nickname torna libero
    await call(db.as('phone-3'), { action: 'profile_create', ...NEW_PROFILE });
  });
});

describe('server: tempo scaduto contro la CPU', () => {
  it('la scelta passa alla CPU, che gioca il round; una volta sola per round', async () => {
    const p = starterProgress(seededRng('pass'));
    const db = memoryStore(p);
    const start = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: ctx.today });
    expect(start.view!.chooser).toBe('player');
    const passed = await call(db.store, { action: 'match_pass', match: start.match! });
    expect(passed.view!.chooser).toBe('cpu');
    expect(passed.view!.passed).toBe(true);
    await expect(call(db.store, { action: 'match_pass', match: start.match! })).rejects.toThrow('not_your_turn');
    const played = await call(db.store, { action: 'match_play', match: start.match! });
    expect(played.view!.round).toBe(1);
    expect(played.view!.history[0].chooser).toBe('cpu');
    expect(played.view!.passed).toBeUndefined();
  });
});

describe('server: rientro con Play Giochi', () => {
  it('il primo accesso collega Play Giochi all\'account; su un telefono nuovo si rientra da soli', async () => {
    const db = memoryDb();
    // telefono nuovo, nessun account: Play Giochi non è ancora collegato a niente
    expect((await call(db.as('phone-1'), { action: 'play_games', code: 'pg:p1' })).playGames).toBe('unlinked');
    await call(db.as('phone-1'), { action: 'profile_create', ...NEW_PROFILE });
    expect((await call(db.as('phone-1'), { action: 'play_games', code: 'pg:p1' })).playGames).toBe('linked');
    // altro telefono (o app reinstallata): stesso giocatore Play Giochi → stesso account, con le sue carte
    const back = await call(db.as('phone-2'), { action: 'play_games', code: 'pg:p1' });
    expect(back.playGames).toBe('signed_in');
    expect(back.profile!.nickname).toBe('Joaquim');
    expect((await call(db.as('phone-2'), { action: 'sync' })).account).toBe(back.account);
    // un dispositivo che ha già un suo account non viene spostato
    await call(db.as('phone-3'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Altro' });
    expect((await call(db.as('phone-3'), { action: 'play_games', code: 'pg:p1' })).playGames).toBe('other');
    // codice non valido
    await expect(call(db.as('phone-4'), { action: 'play_games', code: 'falso' })).rejects.toThrow('bad_play_games');
  });
});

describe('server: modalità Strategica (mano di 3 carte) e jolly di gara', () => {
  it('jolly di gara al mercato: 50 crediti, al massimo 3 per tipo', async () => {
    const db = memoryStore({ ...starterProgress(seededRng('a')), credits: 1000 });
    for (let i = 0; i < 3; i++) await call(db.store, { action: 'buy_boost', kind: 'drs' });
    expect(db.profile!.progress.boosts).toEqual({ drs: 3 });
    expect(db.profile!.progress.credits).toBe(850);
    await expect(call(db.store, { action: 'buy_boost', kind: 'drs' })).rejects.toThrow('boost_max');
    await expect(call(db.store, { action: 'buy_boost', kind: 'turbo' as never })).rejects.toThrow('bad_jolly');
    const poor = memoryStore({ ...starterProgress(seededRng('a')), credits: 40 });
    await expect(call(poor.store, { action: 'buy_boost', kind: 'sc' })).rejects.toThrow('not_enough_credits');
  });

  it('partita intera con la mano: 3 carte, si sceglie quale giocare, il jolly si usa una volta e si toglie dall’inventario', async () => {
    const p = { ...starterProgress(seededRng('a')), boosts: { drs: 1, sc: 2 } };
    const db = memoryStore(p);
    const start = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: '2026-10-16', hand: true });
    let view = start.view!;
    expect(view.hand).toHaveLength(3);
    expect(view.current).toBe(view.hand![0]);
    // la carta scelta (la terza della mano) è quella giocata nel round
    const chosen = view.hand![2];
    const stat = view.chooser === 'player' ? STATS[0].key : undefined;
    let res = await call(db.store, { action: 'match_play', match: start.match!, stat, card: 2, jolly: 'sc' });
    view = res.view!;
    expect(view.history[0].player).toBe(chosen);
    expect(view.history[0].jolly).toBe('sc');
    expect(view.jollyUsed).toBe(true);
    expect(db.profile!.progress.boosts).toEqual({ drs: 1, sc: 1 });
    expect(view.history[0].winner).not.toBe('cpu'); // con la Safety Car il round non si perde
    // secondo jolly nella stessa partita: rifiutato; carta fuori dalla mano: rifiutata
    const s2 = view.chooser === 'player' ? STATS.find((s) => !view.usedStats.includes(s.key))!.key : undefined;
    await expect(call(db.store, { action: 'match_play', match: start.match!, stat: s2, card: 0, jolly: 'drs' })).rejects.toThrow('bad_jolly');
    await expect(call(db.store, { action: 'match_play', match: start.match!, stat: s2, card: 3 })).rejects.toThrow('bad_card');
    while (!view.outcome) {
      const s = view.chooser === 'player' ? STATS.find((x) => !view.usedStats.includes(x.key))!.key : undefined;
      expect(view.hand!.length).toBe(Math.min(3, STATS.length - view.round));
      res = await call(db.store, { action: 'match_play', match: start.match!, stat: s, card: view.hand!.length - 1 });
      view = res.view!;
    }
    expect(view.history).toHaveLength(STATS.length);
    expect(res.rewards).toBeDefined();
    // ogni carta del mazzo giocata una volta sola
    expect(new Set(view.history.map((h) => h.player)).size).toBe(STATS.length);
  });

  it('senza jolly in inventario: rifiutato; nella partita tradizionale niente mano', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    const start = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: '2026-10-16', hand: true });
    const stat = start.view!.chooser === 'player' ? STATS[0].key : undefined;
    await expect(call(db.store, { action: 'match_play', match: start.match!, stat, card: 0, jolly: 'drs' })).rejects.toThrow('no_jolly');
    const classic = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: '2026-10-16' });
    expect(classic.view!.hand).toBeUndefined();
  });
});

describe('server: livello della CPU', () => {
  it('livello salvato nella partita, premi secondo il livello; livello sconosciuto rifiutato', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    await expect(call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: '2026-10-16', level: 'impossible' as never })).rejects.toThrow('bad_level');
    for (const level of ['easy', 'hard'] as const) {
      const before = db.profile!.progress.credits;
      const firstWinBefore = db.profile!.progress.firstWin;
      const start = await call(db.store, { action: 'match_start', deck: deckIds(p), daily: false, date: '2026-10-16', level, hand: true });
      let view = start.view!;
      let res;
      while (!view.outcome) {
        const s = view.chooser === 'player' ? STATS.find((x) => !view.usedStats.includes(x.key))!.key : undefined;
        res = await call(db.store, { action: 'match_play', match: start.match!, stat: s, card: 0 });
        view = res.view!;
      }
      const first = view.outcome === 'player' && firstWinBefore !== '2026-10-16' ? FIRST_WIN_CREDITS : 0;
      const expected = { easy: { player: 4, draw: 3, cpu: 2 }, hard: { player: 16, draw: 8, cpu: 4 } }[level][view.outcome];
      expect(res!.rewards!.credits).toBe(expected + first);
      expect(db.profile!.progress.credits - before).toBe(expected + first);
    }
  });
});

describe('campionati: punti e promozioni', () => {
  const base = () => starterProgress(seededRng('r'));
  it('dal Karting alla Formula 1', () => {
    expect(LEAGUES.map((l) => l.id)).toEqual(['okj', 'ok', 'kz', 'f4', 'fr', 'f3', 'f2', 'f1']);
    expect(leagueOf(0)).toBe(0);
    expect(leagueOf(499)).toBe(0);
    expect(leagueOf(500)).toBe(1);
    expect(leagueOf(1499)).toBe(2);
    expect(leagueOf(1500)).toBe(3);
    expect(leagueOf(4000)).toBe(7);
    expect(leagueOf(99999)).toBe(7);
  });
  it('vittoria, pareggio, sconfitta; si può retrocedere ma non sotto zero coppe', () => {
    const w = applyRanked(base(), 'player');
    expect(w.result).toMatchObject({ delta: 25, points: 25, league: 0 });
    expect(RANKED_POINTS).toEqual({ player: 25, draw: 5, cpu: -19 });
    expect(applyRanked(base(), 'draw').result.points).toBe(5);
    // si può retrocedere: da Karting OK (500) si torna in OK-Junior
    expect(applyRanked({ ...base(), ranked: { points: 510, best: 1 } }, 'cpu').result).toMatchObject({ points: 491, league: 0 });
    // ma le coppe non vanno sotto zero
    expect(applyRanked({ ...base(), ranked: { points: 3, best: 0 } }, 'cpu').result).toMatchObject({ points: 0, delta: -3 });
    expect(applyRanked(base(), 'cpu').result.points).toBe(0);
    const p = { ...base(), ranked: { points: 1505, best: 3 } };
    expect(applyRanked(p, 'cpu').result).toMatchObject({ points: 1486, delta: -19, league: 2 });
    // abbandono: chi esce −7, chi resta +3
    expect(applyRanked(p, 'cpu', true).result).toMatchObject({ points: 1498, delta: -7, forfeit: true });
    expect(applyRanked(p, 'player', true).result).toMatchObject({ points: 1508, delta: 3, forfeit: true });
  });
  it('più si sale di campionato, più Oro si possono mettere nel mazzo (in F1 nessun limite)', () => {
    expect(LEAGUE_MAX_ORO).toHaveLength(LEAGUES.length);
    expect(maxOroOf({})).toBe(1);
    expect(deckCapsOf({})).toEqual({ oro: 1, top: 0 });
    expect(deckCapsOf({ ranked: { points: 500, best: 1 } })).toEqual({ oro: 2, top: 0 });
    expect(deckCapsOf({ ranked: { points: 1000, best: 2 } })).toEqual({ oro: 2, top: 2 });
    expect(maxOroOf({ ranked: { points: 1500, best: 3 } })).toBe(3);
    expect(maxOroOf({ ranked: { points: 5000, best: 7 } })).toBe(7);
    const gold = ALL_CARDS.filter((c) => c.rarity === 'oro' && c.kind === 'team').slice(0, 7);
    expect(deckProblems(gold, CLASSIC, 2).length).toBeGreaterThan(0);
    expect(deckProblems(gold, CLASSIC, 7)).toEqual([]);
  });
  it('la promozione dà il premio una volta sola', () => {
    const p = { ...base(), packs: 0, credits: 0, ranked: { points: 1480, best: 2 } };
    const up = applyRanked(p, 'player');
    expect(up.result).toMatchObject({ promoted: 3, packs: PROMOTION_REWARD[3].packs, credits: PROMOTION_REWARD[3].credits });
    expect(up.progress.packs).toBe(PROMOTION_REWARD[3].packs);
    const again = applyRanked({ ...up.progress, ranked: { points: 1480, best: 3 } }, 'player');
    expect(again.result.promoted).toBeUndefined();
  });
});

describe('campionati: chi inizia', () => {
  const card = (ovr: number) => ({ ovr }) as unknown as import('../types').Card;
  const deck = (...o: number[]) => o.map(card);
  const never = () => { throw new Error('niente sorteggio'); };
  it('guida chi ha la carta più debole; a parità la seconda più debole, poi meno coppe, poi a sorte', () => {
    expect(firstLeader(deck(80, 60, 90), deck(70, 75, 99), 0, 0, never)).toBe('player');
    expect(firstLeader(deck(60, 90), deck(95, 59), 0, 0, never)).toBe('cpu');
    expect(firstLeader(deck(60, 70, 90), deck(60, 72, 50 + 30), 0, 0, never)).toBe('player');
    expect(firstLeader(deck(60, 70), deck(70, 60), 300, 100, never)).toBe('cpu');
    expect(firstLeader(deck(60, 70), deck(70, 60), 100, 100, () => 0.9)).toBe('cpu');
    expect(firstLeader(deck(60, 70), deck(70, 60), 100, 100, () => 0.1)).toBe('player');
  });
});

describe('server: gara classificata', () => {
  function setup() {
    const db = memoryDb();
    const prof = (seed: string, points: number) => {
      const p = starterProgress(seededRng(seed));
      return { progress: { ...withDecks(p, [deckIds(p)], 0), ranked: { points, best: leagueOf(points) } }, version: 1 };
    };
    db.profiles.set('anna', prof('a', 100));
    db.profiles.set('bruno', prof('b', 150));
    db.profiles.set('carla', prof('c', 1400));
    db.profiles.set('dario', prof('d', 480));
    let clock = 1_000_000;
    const c: Ctx = { today: '2026-10-16', rng: seededRng('ranked'), now: () => clock };
    return { db, anna: db.as('anna', 'Anna'), bruno: db.as('bruno', 'Bruno'), carla: db.as('carla', 'Carla'), dario: db.as('dario', 'Dario'), c, tick: (ms: number) => (clock += ms) };
  }
  const join = (s: Store, c: Ctx) => handle({ action: 'ranked_join', date: '2026-10-16' }, s, c);
  // Strategica: ogni round tutti e due scelgono la prima carta; chi guida anche la prima metrica libera
  async function playRanked(a: Store, b: Store, id: string, c: Ctx) {
    for (;;) {
      const va = (await handle({ action: 'pvp_state', match: id }, a, c)).view!;
      if (va.outcome) return va;
      for (const s of [a, b]) {
        const v = (await handle({ action: 'pvp_state', match: id }, s, c)).view!;
        const stat = v.chooser === 'player' ? STATS.find((x) => !v.usedStats.includes(x.key))!.key : undefined;
        await handle({ action: 'pvp_play', match: id, game: 0, card: 0, ...(stat ? { stat } : {}) }, s, c);
      }
    }
  }

  it('Strategica: mano di 3 carte, mosse segrete finché non scelgono entrambi; poi il round si scopre', async () => {
    const t = setup();
    await join(t.anna, t.c);
    const b = await join(t.bruno, t.c);
    const id = b.pvp!.id;
    expect(b.view!.hand).toHaveLength(3);
    const va = (await handle({ action: 'pvp_state', match: id }, t.anna, t.c)).view!;
    const [leader, follower] = va.chooser === 'player' ? [t.anna, t.bruno] : [t.bruno, t.anna];
    const lv = (await handle({ action: 'pvp_state', match: id }, leader, t.c)).view!;
    const stat = STATS[0].key;
    const fv = (await handle({ action: 'pvp_state', match: id }, follower, t.c)).view!;
    // chi risponde non può scegliere la metrica: viene ignorata
    const after = await handle({ action: 'pvp_play', match: id, game: 0, card: 2 }, follower, t.c);
    expect(after.view).toMatchObject({ committed: true, round: 0 });
    await expect(handle({ action: 'pvp_play', match: id, game: 0, card: 1 }, follower, t.c)).rejects.toThrow('not_your_turn');
    // chi guida vede solo che l'altro ha scelto, non cosa
    const seen = await handle({ action: 'pvp_state', match: id }, leader, t.c);
    expect(seen.view!.oppCommitted).toBe(true);
    expect(JSON.stringify(seen)).not.toContain(fv.hand![2]);
    await expect(handle({ action: 'pvp_play', match: id, game: 0, card: 0 }, leader, t.c)).rejects.toThrow('bad_stat');
    const done = await handle({ action: 'pvp_play', match: id, game: 0, card: 1, stat }, leader, t.c);
    const h = done.view!.history[0];
    expect(h).toMatchObject({ stat, player: lv.hand![1], cpu: fv.hand![2] });
    expect(done.view!.committed).toBeUndefined();
  });

  it('Strategica: jolly di gara per entrambi, dalla propria scorta; uno a partita', async () => {
    const t = setup();
    for (const u of ['anna', 'bruno']) t.db.profiles.get(u)!.progress.boosts = { drs: 1, sc: 1 };
    await join(t.anna, t.c);
    const id = (await join(t.bruno, t.c)).pvp!.id;
    const va = (await handle({ action: 'pvp_state', match: id }, t.anna, t.c)).view!;
    const annaLeads = va.chooser === 'player';
    const stat = STATS[0].key;
    const r1 = await handle({ action: 'pvp_play', match: id, game: 0, card: 0, jolly: 'sc', ...(annaLeads ? { stat } : {}) }, t.anna, t.c);
    expect(r1.progress!.boosts!.sc ?? 0).toBe(0);
    const r2 = await handle({ action: 'pvp_play', match: id, game: 0, card: 0, jolly: 'drs', ...(annaLeads ? {} : { stat }) }, t.bruno, t.c);
    const round = r2.view!.history[0];
    // Bruno vede il suo DRS come "jolly" e la Safety Car di Anna come jolly dell'avversario
    expect(round).toMatchObject({ jolly: 'drs', cpuJolly: 'sc' });
    expect(round.winner).not.toBe('player'); // la Safety Car di Anna: Bruno al massimo pareggia
    expect(r2.view!.jollyUsed).toBe(true);
    const annaView = (await handle({ action: 'pvp_state', match: id }, t.anna, t.c)).view!;
    expect(annaView.history[0]).toMatchObject({ jolly: 'sc', cpuJolly: 'drs' });
    const v2 = annaView;
    const stat2 = v2.chooser === 'player' ? STATS.find((x) => !v2.usedStats.includes(x.key))!.key : undefined;
    await expect(handle({ action: 'pvp_play', match: id, game: 0, card: 0, jolly: 'drs', ...(stat2 ? { stat: stat2 } : {}) }, t.anna, t.c)).rejects.toThrow('bad_jolly');
  });

  it('Strategica: allo scadere del tempo chi non ha scelto gioca la prima carta (e la metrica migliore se guida)', async () => {
    const t = setup();
    await join(t.anna, t.c);
    const id = (await join(t.bruno, t.c)).pvp!.id;
    const va = (await handle({ action: 'pvp_state', match: id }, t.anna, t.c)).view!;
    const follower = va.chooser === 'player' ? t.bruno : t.anna;
    await handle({ action: 'pvp_play', match: id, game: 0, card: 1 }, follower, t.c);
    t.tick(PVP_TURN_MS + 1);
    const v = (await handle({ action: 'pvp_state', match: id }, t.anna, t.c)).view!;
    expect(v.history).toHaveLength(1);
    expect(v.round).toBe(1);
  });

  it('Strategica: senza jolly in scorta non si può usare', async () => {
    const t = setup();
    await join(t.anna, t.c);
    const id = (await join(t.bruno, t.c)).pvp!.id;
    const va = (await handle({ action: 'pvp_state', match: id }, t.anna, t.c)).view!;
    await expect(
      handle({ action: 'pvp_play', match: id, game: 0, card: 0, jolly: 'drs', ...(va.chooser === 'player' ? { stat: STATS[0].key } : {}) }, t.anna, t.c),
    ).rejects.toThrow('no_jolly');
  });

  it('nessuno in coda: si aspetta; arriva un giocatore con punti vicini e la gara parte per entrambi', async () => {
    const t = setup();
    const a = await join(t.anna, t.c);
    expect(a.queue).toEqual({ waited: 0, searching: 0, botIn: BOT_AFTER_MS });
    t.tick(3000);
    expect((await handle({ action: 'ranked_poll' }, t.anna, t.c)).queue!.waited).toBe(3000);
    const b = await join(t.bruno, t.c);
    expect(b.pvp).toMatchObject({ status: 'playing', bestOf: 1, opponent: 'Anna', opponentPoints: 100 });
    expect(b.view!.history).toEqual([]);
    const a2 = await handle({ action: 'ranked_poll' }, t.anna, t.c);
    expect(a2.pvp).toMatchObject({ id: b.pvp!.id, opponent: 'Bruno', opponentPoints: 150 });
    expect(t.db.queue.size).toBe(0);
    // rientrare non crea una seconda gara
    expect((await join(t.anna, t.c)).pvp!.id).toBe(b.pvp!.id);
  });

  it('punti lontani: niente accoppiamento fuori dalla finestra di ricerca, mai con un altro campionato; poi il bot', async () => {
    const t = setup();
    await join(t.carla, t.c); // Karting KZ: altro campionato
    await join(t.dario, t.c); // OK-Junior come Anna, ma 380 punti sopra
    expect((await join(t.anna, t.c)).queue).toEqual({ waited: 0, searching: 2, botIn: BOT_AFTER_MS });
    t.tick(BOT_AFTER_MS - 1000);
    for (const s of [t.carla, t.dario, t.anna]) expect((await handle({ action: 'ranked_poll' }, s, t.c)).queue).toBeDefined();
    t.tick(1000);
    // nessun avversario abbastanza vicino: ognuno corre contro il bot del suo campionato
    for (const [s, pts] of [[t.anna, 100], [t.carla, 1400]] as const) {
      const got = await handle({ action: 'ranked_poll' }, s, t.c);
      expect(got.pvp).toMatchObject({ bot: true });
      expect(leagueOf(got.pvp!.opponentPoints!)).toBe(leagueOf(pts));
    }
  });

  it('chi ha chiuso l\'app (non controlla da un po\') non viene preso; uscire dalla coda', async () => {
    const t = setup();
    await join(t.anna, t.c);
    t.tick(20_000);
    expect((await join(t.bruno, t.c)).queue).toBeDefined();
    await handle({ action: 'ranked_cancel' }, t.bruno, t.c);
    await expect(handle({ action: 'ranked_poll' }, t.bruno, t.c)).rejects.toThrow('not_queued');
  });

  it('partita secca: alla fine punti campionato a entrambi; chi abbandona perde', async () => {
    const t = setup();
    await join(t.anna, t.c);
    const b = await join(t.bruno, t.c);
    const id = b.pvp!.id;
    await playRanked(t.anna, t.bruno, id, t.c);
    const ra = await handle({ action: 'pvp_state', match: id }, t.anna, t.c);
    const rb = await handle({ action: 'pvp_state', match: id }, t.bruno, t.c);
    expect(ra.pvp!.status).toBe('finished');
    const oa = ra.pvp!.seriesOutcome!;
    const after = (pts: number, o: keyof typeof RANKED_POINTS) => Math.max(0, pts + RANKED_POINTS[o]);
    expect(ra.rewards!.ranked!.points).toBe(after(100, oa));
    expect(rb.rewards!.ranked!.points).toBe(after(150, rb.pvp!.seriesOutcome!));
    expect(t.db.profiles.get('anna')!.progress.ranked!.points).toBe(ra.rewards!.ranked!.points);
    // video a fine gara: in Ranked le monete si triplicano
    for (const [u, r] of [['anna', ra], ['bruno', rb]] as const)
      expect(t.db.profiles.get(u)!.progress.matchBonus).toEqual(r.rewards!.credits > 0 ? { credits: r.rewards!.credits, mult: 3 } : undefined);
    // nuova gara, Anna abbandona subito
    await join(t.anna, t.c);
    const b2 = await join(t.bruno, t.c);
    expect(b2.pvp!.id).not.toBe(id);
    const before = t.db.profiles.get('bruno')!.progress.ranked!.points;
    const annaBefore = t.db.profiles.get('anna')!.progress.ranked!.points;
    await handle({ action: 'pvp_quit', match: b2.pvp!.id }, t.anna, t.c);
    // abbandono: chi esce −7, chi resta +3 (regalare vittorie non conviene)
    expect(t.db.profiles.get('bruno')!.progress.ranked!.points).toBe(before + RANKED_FORFEIT.winner);
    expect(t.db.profiles.get('anna')!.progress.ranked!.points).toBe(Math.max(0, annaBefore + RANKED_FORFEIT.quitter));
    const rb2 = await handle({ action: 'pvp_state', match: b2.pvp!.id }, t.bruno, t.c);
    expect(rb2.rewards!.ranked!.forfeit).toBe(true);
  });

  it('contro lo stesso avversario valgono punti solo le prime 3 gare in 24 ore', async () => {
    const t = setup();
    const deltas: number[] = [];
    for (let i = 0; i < 4; i++) {
      await join(t.anna, t.c);
      let b = await join(t.bruno, t.c);
      // coppe ormai lontane: si aspetta che la ricerca si allarghi
      if (!b.pvp) {
        t.tick(10_000);
        await handle({ action: 'ranked_poll' }, t.anna, t.c);
        b = await handle({ action: 'ranked_poll' }, t.bruno, t.c);
      }
      await playRanked(t.anna, t.bruno, b.pvp!.id, t.c);
      const r = await handle({ action: 'pvp_state', match: b.pvp!.id }, t.anna, t.c);
      deltas.push(r.rewards!.ranked!.delta);
      if (i === 3) expect(r.rewards!.ranked!.noPoints).toBe('same');
    }
    expect(deltas[3]).toBe(0);
  });

  // contro il bot gioca solo il giocatore: il bot ha già scelto la sua mossa a ogni round
  async function playBot(s: Store, id: string, c: Ctx) {
    for (;;) {
      const v = (await handle({ action: 'pvp_state', match: id }, s, c)).view!;
      if (v.outcome) return v;
      expect(v.oppCommitted).toBe(true);
      const stat = v.chooser === 'player' ? STATS.find((x) => !v.usedStats.includes(x.key))!.key : undefined;
      await handle({ action: 'pvp_play', match: id, game: 0, card: 0, ...(stat ? { stat } : {}) }, s, c);
    }
  }

  it('bot: prima sempre un giocatore vero; il bot solo dopo il tempo di attesa', async () => {
    const t = setup();
    await join(t.anna, t.c);
    t.tick(BOT_AFTER_MS - 5000);
    const a = await handle({ action: 'ranked_poll' }, t.anna, t.c);
    expect(a.queue).toMatchObject({ botIn: 5000 });
    // arriva Bruno prima dello scadere: gara tra loro due, niente bot
    const b = await join(t.bruno, t.c);
    expect(b.pvp).toMatchObject({ opponent: 'Anna' });
    expect(b.pvp!.bot).toBeUndefined();
    // Dario da solo: passato il tempo, il bot
    await join(t.dario, t.c);
    t.tick(BOT_AFTER_MS - 1);
    expect((await handle({ action: 'ranked_poll' }, t.dario, t.c)).queue).toBeDefined();
    t.tick(1);
    const d = await handle({ action: 'ranked_poll' }, t.dario, t.c);
    expect(d.pvp).toMatchObject({ status: 'playing', bot: true, bestOf: 1 });
    expect(d.pvp!.opponent).toMatch(/Bot/);
    expect(BOT_AFTER_MS).toBe(5000);
    expect(d.view!.chooser).toBe('player'); // contro il bot parte sempre il giocatore
    expect(t.db.queue.has('dario')).toBe(false);
    // rientrare non crea una seconda gara
    expect((await join(t.dario, t.c)).pvp!.id).toBe(d.pvp!.id);
  });

  it('bot: coppe vinte dimezzate, perse uguali; niente amicizia né vittoria online', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const t = setup();
      t.c.rng = seededRng(`bot${i}`);
      await join(t.anna, t.c);
      t.tick(BOT_AFTER_MS);
      const id = (await handle({ action: 'ranked_poll' }, t.anna, t.c)).pvp!.id;
      await playBot(t.anna, id, t.c);
      const r = await handle({ action: 'pvp_state', match: id }, t.anna, t.c);
      const o = r.pvp!.seriesOutcome!;
      seen.add(o);
      expect(r.rewards!.ranked).toMatchObject({ bot: true, delta: Math.max(0, 100 + RANKED_BOT_POINTS[o]) - 100 });
      expect(t.db.profiles.get('anna')!.progress.ranked!.points).toBe(Math.max(0, 100 + RANKED_BOT_POINTS[o]));
      expect(t.db.profiles.get('anna')!.progress.stats?.pvpWins ?? 0).toBe(0);
      await expect(handle({ action: 'friend_add', match: id }, t.anna, t.c)).rejects.toThrow('no_match');
    }
    expect(RANKED_BOT_POINTS.player).toBe(Math.floor(RANKED_POINTS.player / 2));
    expect(RANKED_BOT_POINTS.cpu).toBe(RANKED_POINTS.cpu);
    // vittoria, pareggio e sconfitta contro il bot (e i normali punti contro un giocatore)
    const base = { ...starterProgress(seededRng('x')), ranked: { points: 600, best: 1 } };
    expect(applyRanked(base, 'player', false, true).result).toMatchObject({ delta: 12, bot: true });
    expect(applyRanked(base, 'draw', false, true).result.delta).toBe(2);
    expect(applyRanked(base, 'cpu', false, true).result.delta).toBe(-19);
    expect(applyRanked(base, 'player').result.delta).toBe(25);
  });

  it('i punti campionato non arrivano mai dal telefono', async () => {
    const guest = { ...starterProgress(seededRng('g')), ranked: { points: 5000, best: 5 } };
    const res = await call(memoryStore().store, { action: 'profile_create', ...NEW_PROFILE, guest });
    expect(res.progress!.ranked).toBeUndefined();
  });
});

describe('server: invita un amico', () => {
  it('il codice è sempre lo stesso; l\'amico che si iscrive con il codice ti porta 2 pacchetti (una volta sola)', async () => {
    const db = memoryDb();
    db.profiles.set('anna', { progress: { ...starterProgress(seededRng('a')), packs: 0 }, version: 1 });
    const anna = db.as('anna');
    const { inviteCode, referrals } = await call(anna, { action: 'invite_code' });
    expect(inviteCode).toMatch(/^[A-Z2-9]{6}$/);
    expect(referrals).toBe(0);
    expect((await call(anna, { action: 'invite_code' })).inviteCode).toBe(inviteCode);
    await call(db.as('dario'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Dario', referral: inviteCode!.toLowerCase() });
    expect(db.profiles.get('anna')!.progress.packs).toBe(REFERRAL_PACKS);
    expect((await call(anna, { action: 'invite_code' })).referrals).toBe(1);
    // il proprio codice e quelli sbagliati non danno niente (e non bloccano l'iscrizione)
    await call(db.as('ugo'), { action: 'profile_create', ...NEW_PROFILE, nickname: 'Ugo', referral: 'ZZZZZZ' });
    expect(db.profiles.get('anna')!.progress.packs).toBe(REFERRAL_PACKS);
  });

  it('al massimo 10 amici premiati', async () => {
    const db = memoryDb();
    db.profiles.set('anna', { progress: { ...starterProgress(seededRng('a')), packs: 0, referrals: MAX_REFERRALS - 1 }, version: 1 });
    const { inviteCode } = await call(db.as('anna'), { action: 'invite_code' });
    for (const n of ['Uno', 'Due']) await call(db.as(n), { action: 'profile_create', ...NEW_PROFILE, nickname: n, referral: inviteCode });
    expect(db.profiles.get('anna')!.progress).toMatchObject({ packs: REFERRAL_PACKS, referrals: MAX_REFERRALS });
  });
});

describe('server: scambi tra amici', () => {
  const D = '2026-10-16';
  const bronze = ALL_CARDS.filter((c) => c.rarity === 'bronzo' && c.kind === 'team');
  const silver = ALL_CARDS.find((c) => c.rarity === 'argento' && c.kind === 'team')!;
  const [X, Y, Z, W] = bronze;
  // due (o più) giocatori con le carte indicate, amici da `hoursAgo` ore
  function setup(cards: Record<string, Record<string, number>>, hoursAgo = 49) {
    const db = memoryDb();
    for (const [uid, owned] of Object.entries(cards)) db.profiles.set(uid, { progress: { ...starterProgress(), owned: { ...owned } }, version: 1 });
    const users = Object.keys(cards);
    for (const u of users.slice(1)) {
      db.friendships.add(`a|${u}`).add(`${u}|a`);
      db.friendTimes.set(`a|${u}`, Date.now() - hoursAgo * 3_600_000).set(`${u}|a`, Date.now() - hoursAgo * 3_600_000);
    }
    return db;
  }
  const owned = (db: ReturnType<typeof memoryDb>, uid: string) => db.profiles.get(uid)!.progress.owned;

  it('opzioni: i miei doppioni che lui non ha, i suoi che io non ho', async () => {
    const db = setup({ a: { [X.id]: 3, [Z.id]: 1 }, b: { [Y.id]: 2, [Z.id]: 2 } });
    const { tradeOptions } = await call(db.as('a'), { action: 'trade_options', friend: 'b', date: D });
    expect(tradeOptions!.mine).toEqual([X.id]);
    expect(tradeOptions!.theirs).toEqual([Y.id]); // Z: ce l'ho già
    expect(tradeOptions!.today).toBe(0);
  });

  it('proposta e accettazione: una carta a testa, stessa rarità', async () => {
    const db = setup({ a: { [X.id]: 3 }, b: { [Y.id]: 2 } });
    const { trades } = await call(db.as('a'), { action: 'trade_propose', friend: 'b', give: X.id, want: Y.id, date: D });
    expect(trades).toHaveLength(1);
    const inbox = (await call(db.as('b'), { action: 'trade_list' })).trades!;
    expect(inbox[0]).toMatchObject({ incoming: true, friend: 'a', give: Y.id, want: X.id });
    await expect(call(db.as('a'), { action: 'trade_accept', trade: inbox[0].id, date: D })).rejects.toThrow('no_trade');
    const res = await call(db.as('b'), { action: 'trade_accept', trade: inbox[0].id, date: D });
    expect(res.progress!.owned).toMatchObject({ [X.id]: 1, [Y.id]: 1 });
    expect(owned(db, 'a')).toMatchObject({ [X.id]: 2, [Y.id]: 1 });
    expect(owned(db, 'b')).toMatchObject({ [X.id]: 1, [Y.id]: 1 });
    expect(res.trades).toEqual([]);
    expect(db.profiles.get('a')!.progress.trade).toMatchObject({ given: { [X.id]: 1 }, day: D, n: 1 });
  });

  it('regole: stessa rarità, solo doppioni, solo carte che non hai, amici da almeno 2 giorni', async () => {
    const db = setup({ a: { [X.id]: 2, [W.id]: 1, [silver.id]: 2 }, b: { [Y.id]: 2, [W.id]: 2, [Z.id]: 2 } });
    const a = db.as('a');
    await expect(call(a, { action: 'trade_propose', friend: 'b', give: silver.id, want: Y.id, date: D })).rejects.toThrow('trade_rarity');
    await expect(call(a, { action: 'trade_propose', friend: 'b', give: W.id, want: Y.id, date: D })).rejects.toThrow('trade_not_yours');
    await expect(call(a, { action: 'trade_propose', friend: 'b', give: X.id, want: W.id, date: D })).rejects.toThrow('trade_already_owned');
    await expect(call(a, { action: 'trade_propose', friend: 'c', give: X.id, want: Y.id, date: D })).rejects.toThrow('not_friend');
    const fresh = setup({ a: { [X.id]: 2 }, b: { [Y.id]: 2 } }, 10);
    await expect(call(fresh.as('a'), { action: 'trade_propose', friend: 'b', give: X.id, want: Y.id, date: D })).rejects.toThrow('trade_too_soon');
  });

  it('la stessa carta si cede al massimo 2 volte', async () => {
    const db = setup({ a: { [X.id]: 6 }, b: { [Y.id]: 2 }, c: { [Z.id]: 2 }, d: { [W.id]: 2 } });
    for (const [u, card] of [['b', Y], ['c', Z]] as const) {
      const { trades } = await call(db.as('a'), { action: 'trade_propose', friend: u, give: X.id, want: card.id, date: D });
      await call(db.as(u), { action: 'trade_accept', trade: trades!.find((t) => t.friend === u)!.id, date: D });
    }
    expect(owned(db, 'a')[X.id]).toBe(4);
    await expect(call(db.as('a'), { action: 'trade_propose', friend: 'd', give: X.id, want: W.id, date: D })).rejects.toThrow('trade_not_yours');
  });

  it('al massimo 3 scambi al giorno', async () => {
    const extra = bronze.slice(4, 8);
    const db = setup({ a: Object.fromEntries(extra.map((c) => [c.id, 2])), b: { [X.id]: 2, [Y.id]: 2, [Z.id]: 2, [W.id]: 2 } });
    for (let i = 0; i < 3; i++) {
      const { trades } = await call(db.as('a'), { action: 'trade_propose', friend: 'b', give: extra[i].id, want: bronze[i].id, date: D });
      await call(db.as('b'), { action: 'trade_accept', trade: trades![0].id, date: D });
    }
    await expect(call(db.as('a'), { action: 'trade_propose', friend: 'b', give: extra[3].id, want: W.id, date: D })).rejects.toThrow('trade_daily_limit');
  });

  it('rifiutare e ritirare; proposta non più possibile si chiude all’accettazione', async () => {
    const db = setup({ a: { [X.id]: 2, [Z.id]: 2 }, b: { [Y.id]: 2 } });
    let t = (await call(db.as('a'), { action: 'trade_propose', friend: 'b', give: X.id, want: Y.id, date: D })).trades![0];
    expect((await call(db.as('b'), { action: 'trade_decline', trade: t.id })).trades).toEqual([]);
    t = (await call(db.as('a'), { action: 'trade_propose', friend: 'b', give: X.id, want: Y.id, date: D })).trades![0];
    expect((await call(db.as('a'), { action: 'trade_cancel', trade: t.id })).trades).toEqual([]);
    t = (await call(db.as('a'), { action: 'trade_propose', friend: 'b', give: X.id, want: Y.id, date: D })).trades![0];
    // nel frattempo b ha già preso X in un altro modo
    db.profiles.get('b')!.progress.owned[X.id] = 1;
    await expect(call(db.as('b'), { action: 'trade_accept', trade: t.id, date: D })).rejects.toThrow('trade_already_owned');
    expect(db.trades.get(t.id)!.status).toBe('cancelled');
    expect(owned(db, 'a')[X.id]).toBe(2);
  });

  it('al massimo 3 proposte aperte; la stessa proposta non si duplica', async () => {
    const db = setup({ a: { [X.id]: 2, [Z.id]: 2, [W.id]: 2, [bronze[4].id]: 2 }, b: { [Y.id]: 2 } });
    const a = db.as('a');
    await call(a, { action: 'trade_propose', friend: 'b', give: X.id, want: Y.id, date: D });
    expect((await call(a, { action: 'trade_propose', friend: 'b', give: X.id, want: Y.id, date: D })).trades).toHaveLength(1);
    await call(a, { action: 'trade_propose', friend: 'b', give: Z.id, want: Y.id, date: D });
    await call(a, { action: 'trade_propose', friend: 'b', give: W.id, want: Y.id, date: D });
    await expect(call(a, { action: 'trade_propose', friend: 'b', give: bronze[4].id, want: Y.id, date: D })).rejects.toThrow('trade_pending_max');
  });
});

describe('server: bacheca scambi', () => {
  const D = '2026-10-16';
  const bronze = ALL_CARDS.filter((c) => c.rarity === 'bronzo' && c.kind === 'team');
  const silver = ALL_CARDS.filter((c) => c.rarity === 'argento' && c.kind === 'team');
  const [X, Y, Z, W, V] = bronze;
  function setup(cards: Record<string, Record<string, number>>) {
    const db = memoryDb();
    for (const [uid, owned] of Object.entries(cards)) db.profiles.set(uid, { progress: { ...starterProgress(), owned: { ...owned } }, version: 1 });
    return db;
  }
  const prog = (db: ReturnType<typeof memoryDb>, uid: string) => db.profiles.get(uid)!.progress;

  it('offerta e cessione: chi cede riceve il doppione e 10 crediti, anche senza essere amici', async () => {
    const db = setup({ a: { [X.id]: 2 }, b: { [Y.id]: 3 } });
    const { market } = await call(db.as('a', 'Anna'), { action: 'market_offer', give: X.id, wants: [Y.id, Z.id], date: D });
    expect(market!.offers).toHaveLength(1);
    expect(market!.offers[0]).toMatchObject({ mine: true, give: X.id, wants: [Y.id, Z.id], status: 'open' });
    const seen = (await call(db.as('b', 'Bruno'), { action: 'market_list', date: D })).market!;
    expect(seen.offers[0]).toMatchObject({ mine: false, ownerName: 'Anna', give: X.id, friend: false });
    const credits = prog(db, 'b').credits;
    await expect(call(db.as('b'), { action: 'market_fill', offer: seen.offers[0].id, want: W.id, date: D })).rejects.toThrow('trade_bad_card');
    await expect(call(db.as('b'), { action: 'market_fill', offer: seen.offers[0].id, want: Z.id, date: D })).rejects.toThrow('trade_not_yours');
    const res = await call(db.as('b'), { action: 'market_fill', offer: seen.offers[0].id, want: Y.id, date: D });
    expect(res.marketReward).toBe(10);
    expect(res.progress!.credits).toBe(credits + 10);
    expect(prog(db, 'b').owned).toMatchObject({ [Y.id]: 2, [X.id]: 1 });
    expect(prog(db, 'a').owned).toMatchObject({ [X.id]: 1, [Y.id]: 1 });
    expect(res.market!.fillsToday).toBe(1);
    // chi offriva vede chi gli ha dato la carta e può aggiungerlo agli amici (e viceversa)
    const mine = (await call(db.as('a'), { action: 'market_list', date: D })).market!.offers[0];
    expect(mine).toMatchObject({ status: 'done', taker: 'b', takerName: 'Bruno', got: Y.id, friend: false });
    await call(db.as('a'), { action: 'friend_add_offer', offer: mine.id });
    expect(db.friendships.has('a|b')).toBe(true);
    // conclusa: non si può più accettare
    await expect(call(db.as('b'), { action: 'market_fill', offer: mine.id, want: Y.id, date: D })).rejects.toThrow('mk_gone');
  });

  it('regole dell\'offerta: doppione, fino a 3 carte della stessa rarità che non hai, massimo 2 aperte', async () => {
    const db = setup({ a: { [X.id]: 2, [Y.id]: 2, [Z.id]: 3, [W.id]: 1, [silver[0].id]: 2 } });
    const a = db.as('a');
    await expect(call(a, { action: 'market_offer', give: W.id, wants: [V.id], date: D })).rejects.toThrow('trade_not_yours');
    await expect(call(a, { action: 'market_offer', give: X.id, wants: [silver[1].id], date: D })).rejects.toThrow('trade_rarity');
    await expect(call(a, { action: 'market_offer', give: X.id, wants: [W.id], date: D })).rejects.toThrow('trade_already_owned');
    await expect(call(a, { action: 'market_offer', give: X.id, wants: [], date: D })).rejects.toThrow('trade_bad_card');
    await expect(call(a, { action: 'market_offer', give: X.id, wants: bronze.slice(5, 9).map((c) => c.id), date: D })).rejects.toThrow('trade_bad_card');
    await call(a, { action: 'market_offer', give: X.id, wants: [V.id], date: D });
    await expect(call(a, { action: 'market_offer', give: X.id, wants: [V.id], date: D })).rejects.toThrow('mk_same_card');
    await call(a, { action: 'market_offer', give: Y.id, wants: [V.id], date: D });
    await expect(call(a, { action: 'market_offer', give: Z.id, wants: [V.id], date: D })).rejects.toThrow('mk_open_max');
    // ritirata: si libera il posto
    const first = (await call(a, { action: 'market_list', date: D })).market!.offers.find((o) => o.give === X.id)!;
    await call(a, { action: 'market_cancel', offer: first.id, date: D });
    await call(a, { action: 'market_offer', give: Z.id, wants: [V.id], date: D });
    await expect(call(a, { action: 'market_fill', offer: first.id, want: V.id, date: D })).rejects.toThrow('mk_gone');
  });

  it('non accetti la tua offerta; dopo 4 ore scade; se chi offre non ha più il doppione si chiude', async () => {
    const db = setup({ a: { [X.id]: 2 }, b: { [Y.id]: 2 } });
    await call(db.as('a'), { action: 'market_offer', give: X.id, wants: [Y.id], date: D });
    const [o] = [...db.offers.values()];
    await expect(call(db.as('a'), { action: 'market_fill', offer: o.id, want: Y.id, date: D })).rejects.toThrow('mk_own');
    // chi offre ha usato il doppione in altro modo
    db.profiles.get('a')!.progress.owned[X.id] = 1;
    await expect(call(db.as('b'), { action: 'market_fill', offer: o.id, want: Y.id, date: D })).rejects.toThrow('mk_gone');
    expect(o.status).toBe('cancelled');
    db.profiles.get('a')!.progress.owned[X.id] = 2;
    await call(db.as('a'), { action: 'market_offer', give: X.id, wants: [Y.id], date: D });
    const o2 = [...db.offers.values()].find((x) => x.status === 'open')!;
    o2.createdAt -= 4 * 3_600_000 + 1;
    expect((await call(db.as('b'), { action: 'market_list', date: D })).market!.offers).toEqual([]);
    await expect(call(db.as('b'), { action: 'market_fill', offer: o2.id, want: Y.id, date: D })).rejects.toThrow('mk_gone');
  });

  it('massimo 5 carte cedute al giorno in bacheca', async () => {
    const owners = Object.fromEntries(bronze.slice(0, 6).map((c, i) => [`o${i}`, { [c.id]: 2 }]));
    const db = setup({ ...owners, b: { [V.id]: 2, [W.id]: 2, [silver[0].id]: 0 } });
    const want = bronze[10];
    db.profiles.get('b')!.progress.owned = { [want.id]: 20 };
    for (let i = 0; i < 6; i++) await call(db.as(`o${i}`), { action: 'market_offer', give: bronze[i].id, wants: [want.id], date: D });
    const list = (await call(db.as('b'), { action: 'market_list', date: D })).market!.offers;
    expect(list).toHaveLength(6);
    // la stessa carta si cede al massimo 2 volte: per il test se ne azzera il conteggio
    for (let i = 0; i < 5; i++) {
      await call(db.as('b'), { action: 'market_fill', offer: list[i].id, want: want.id, date: D });
      db.profiles.get('b')!.progress.trade!.given = {};
    }
    await expect(call(db.as('b'), { action: 'market_fill', offer: list[5].id, want: want.id, date: D })).rejects.toThrow('mk_daily_limit');
  });
});

describe('server: premio giornaliero', () => {
  const day = (d: number) => `2026-10-${String(d).padStart(2, '0')}`;
  const at = (d: number): Ctx => ({ today: day(d), rng: seededRng('t') });
  it('sette giorni di fila, poi si ricomincia; una volta al giorno', async () => {
    const db = memoryStore(starterProgress());
    const start = db.profile!.progress;
    for (let d = 1; d <= 7; d++) await handle({ action: 'login_reward', date: day(d) }, db.store, at(d));
    const p = db.profile!.progress;
    expect(p.credits - start.credits).toBe(20 + 40 + 60 + 100);
    expect(p.packs - start.packs).toBe(2);
    expect(p.jolly - start.jolly).toBe(1);
    expect(p.boosts?.drs).toBe(1);
    expect(p.login).toEqual({ last: day(7), day: 7 });
    await expect(handle({ action: 'login_reward', date: day(7) }, db.store, at(7))).rejects.toThrow('login_claimed');
    await handle({ action: 'login_reward', date: day(8) }, db.store, at(8));
    expect(db.profile!.progress.login).toEqual({ last: day(8), day: 1 });
  });
  it('saltando un giorno si riparte dal giorno 1', async () => {
    const db = memoryStore(starterProgress());
    await handle({ action: 'login_reward', date: day(1) }, db.store, at(1));
    await handle({ action: 'login_reward', date: day(2) }, db.store, at(2));
    await handle({ action: 'login_reward', date: day(4) }, db.store, at(4));
    expect(db.profile!.progress.login).toEqual({ last: day(4), day: 1 });
  });
  it('DRS già al massimo: crediti al posto del jolly', async () => {
    const db = memoryStore({ ...starterProgress(), boosts: { drs: 3 }, login: { last: day(2), day: 3 } });
    const before = db.profile!.progress.credits;
    await handle({ action: 'login_reward', date: day(3) }, db.store, at(3));
    expect(db.profile!.progress.boosts?.drs).toBe(3);
    expect(db.profile!.progress.credits - before).toBe(30);
  });
});

describe('server: video con premio', () => {
  const today = '2026-10-05';
  const ctx: Ctx = { today, rng: seededRng('ad') };
  const nonce = (i: number) => `nonce-video-${String(i).padStart(6, '0')}`;
  it('premia solo i video confermati da Google, una volta sola, al massimo 5 al giorno', async () => {
    const db = memoryStore(starterProgress());
    const start = db.profile!.progress.credits;
    // senza conferma di Google niente premio
    await expect(handle({ action: 'ad_reward', nonce: nonce(0), date: today }, db.store, ctx)).rejects.toThrow('ad_not_verified');
    for (let i = 0; i < 7; i++) db.adViews.set(nonce(i), { at: Date.now(), by: null });
    await handle({ action: 'ad_reward', nonce: nonce(0), date: today }, db.store, ctx);
    expect(db.profile!.progress.credits - start).toBe(25);
    // lo stesso video non si incassa due volte
    await expect(handle({ action: 'ad_reward', nonce: nonce(0), date: today }, db.store, ctx)).rejects.toThrow('ad_not_verified');
    for (let i = 1; i < 5; i++) await handle({ action: 'ad_reward', nonce: nonce(i), date: today }, db.store, ctx);
    expect(db.profile!.progress.credits - start).toBe(125);
    expect(db.profile!.progress.ads).toEqual({ day: today, n: 5 });
    await expect(handle({ action: 'ad_reward', nonce: nonce(5), date: today }, db.store, ctx)).rejects.toThrow('ads_limit');
    // il giorno dopo si ricomincia
    await handle({ action: 'ad_reward', nonce: nonce(5), date: '2026-10-06' }, db.store, { ...ctx, today: '2026-10-06' });
    expect(db.profile!.progress.ads).toEqual({ day: '2026-10-06', n: 1 });
  });
  it('video a fine gara: monete dell\'ultima gara ×2 in allenamento, una volta sola', async () => {
    const p = starterProgress(seededRng('a'));
    const db = memoryStore(p);
    // senza una gara finita non c'è niente da moltiplicare
    db.adViews.set(nonce(0), { at: Date.now(), by: null });
    await expect(handle({ action: 'ad_match_bonus', nonce: nonce(0), date: today }, db.store, ctx)).rejects.toThrow('no_match_bonus');
    const start = await handle({ action: 'match_start', deck: deckIds(p), daily: false, date: today }, db.store, ctx);
    let view = start.view!;
    let res;
    while (!view.outcome) {
      const stat = view.chooser === 'player' ? STATS.find((s) => !view.usedStats.includes(s.key))!.key : undefined;
      res = await handle({ action: 'match_play', match: start.match!, stat }, db.store, ctx);
      view = res.view!;
    }
    const won = res!.rewards!.credits;
    expect(won).toBeGreaterThan(0);
    expect(db.profile!.progress.matchBonus).toEqual({ credits: won, mult: 2 });
    const before = db.profile!.progress.credits;
    // video non confermato da Google: niente
    await expect(handle({ action: 'ad_match_bonus', nonce: nonce(1), date: today }, db.store, ctx)).rejects.toThrow('ad_not_verified');
    const got = await handle({ action: 'ad_match_bonus', nonce: nonce(0), date: today }, db.store, ctx);
    expect(got.credits).toBe(won);
    expect(db.profile!.progress.credits - before).toBe(won);
    expect(db.profile!.progress.matchBonus).toBeUndefined();
    // un secondo video sulla stessa gara non vale, e non tocca i video del negozio
    db.adViews.set(nonce(2), { at: Date.now(), by: null });
    await expect(handle({ action: 'ad_match_bonus', nonce: nonce(2), date: today }, db.store, ctx)).rejects.toThrow('no_match_bonus');
    expect(db.profile!.progress.ads).toBeUndefined();
  });
  it('il premio del video a fine gara non arriva mai dal telefono', async () => {
    const guest = { ...starterProgress(seededRng('g')), matchBonus: { credits: 500, mult: 3 } };
    const res = await handle({ action: 'profile_create', ...NEW_PROFILE, guest }, memoryStore().store, ctx);
    expect(res.progress!.matchBonus).toBeUndefined();
  });
  it('conferme vecchie (più di un\'ora) o codici strani non valgono', async () => {
    const db = memoryStore(starterProgress());
    db.adViews.set(nonce(1), { at: Date.now() - 2 * 3_600_000, by: null });
    await expect(handle({ action: 'ad_reward', nonce: nonce(1), date: today }, db.store, ctx)).rejects.toThrow('ad_not_verified');
    await expect(handle({ action: 'ad_reward', nonce: 'x', date: today }, db.store, ctx)).rejects.toThrow('bad_ad');
  });
});

describe('server: pagina admin', () => {
  it('solo l\'admin vede chi è online, i più recenti per primi', async () => {
    const db = memoryDb();
    db.profiles.set('me', { progress: starterProgress(), version: 1 });
    db.profiles.set('admin', { progress: starterProgress(), version: 1 });
    await db.as('me').touch(Date.now() - 60_000);
    await db.as('admin').touch(Date.now());
    await expect(handle({ action: 'admin_players' }, db.as('me'), { today: '2026-10-05', rng: seededRng('a') })).rejects.toThrow('forbidden');
    const res = await handle({ action: 'admin_players' }, db.as('admin'), { today: '2026-10-05', rng: seededRng('a') });
    expect(res.adminPlayers!.map((p) => p.id)).toEqual(['admin', 'me']);
  });
});

describe('server: top 100 Ranked', () => {
  it('posizione in classifica per chi ha coppe e profilo; fuori classifica null', async () => {
    const db = memoryDb();
    const acc = (nick: string) => ({ nickname: nick, avatar: { ...AVATAR }, favorite: null, movedTo: null, recoveryHash: null, legacy: null });
    const prof = (pts: number) => ({ progress: { ...starterProgress(seededRng(String(pts))), ranked: { points: pts, best: 0 } }, version: 1 });
    db.profiles.set('anna', prof(300));
    db.profiles.set('bruno', prof(900));
    db.profiles.set('carla', prof(0));
    for (const [id, n] of [['anna', 'Anna'], ['bruno', 'Bruno'], ['carla', 'Carla']]) db.accounts.set(id, acc(n));
    const ctx: Ctx = { today: '2026-12-02', rng: seededRng('top') };
    expect((await handle({ action: 'sync' }, db.as('bruno'), ctx)).rank).toBe(1);
    expect((await handle({ action: 'sync' }, db.as('anna'), ctx)).rank).toBe(2);
    expect((await handle({ action: 'sync' }, db.as('carla'), ctx)).rank).toBeNull();
  });

  it('elenco della top 100: posizione, nome, coppe, online, sviluppatore', async () => {
    const db = memoryDb();
    const acc = (nick: string) => ({ nickname: nick, avatar: { ...AVATAR }, favorite: null, movedTo: null, recoveryHash: null, legacy: null });
    const prof = (pts: number) => ({ progress: { ...starterProgress(seededRng(String(pts))), ranked: { points: pts, best: 0 } }, version: 1 });
    db.profiles.set('anna', prof(300));
    db.profiles.set('admin', prof(900));
    for (const [id, n] of [['anna', 'Anna'], ['admin', 'Joaquim']]) db.accounts.set(id, acc(n));
    db.as('admin', 'Joaquim');
    const ctx: Ctx = { today: '2026-12-02', rng: seededRng('top') };
    const { top } = await handle({ action: 'ranked_top' }, db.as('anna', 'Anna'), ctx);
    expect(top).toEqual([
      { id: 'admin', rank: 1, name: 'Joaquim', avatar: null, points: 900, online: false, dev: true },
      { id: 'anna', rank: 2, name: 'Anna', avatar: null, points: 300, online: true, me: true },
    ]);
    expect((await handle({ action: 'sync' }, db.as('admin'), ctx)).dev).toBe(true);
    expect((await handle({ action: 'sync' }, db.as('anna'), ctx)).dev).toBeUndefined();
  });

  it('scheda di un giocatore: statistiche pubbliche, solo profili con nickname', async () => {
    const db = memoryDb();
    const acc = (nick: string) => ({ nickname: nick, avatar: { ...AVATAR }, favorite: 'lewis-hamilton', movedTo: null, recoveryHash: null, legacy: null });
    db.profiles.set('anna', { progress: { ...starterProgress(seededRng('a')), wins: 7, losses: 3, draws: 1, ranked: { points: 300, best: 2 }, stats: { pvpWins: 4, packs: 9 } }, version: 1 });
    db.profiles.set('bruno', { progress: starterProgress(seededRng('b')), version: 1 });
    db.accounts.set('anna', acc('Anna'));
    const ctx: Ctx = { today: '2026-12-02', rng: seededRng('top') };
    const { player } = await handle({ action: 'player_stats', player: 'anna' }, db.as('bruno', 'Bruno'), ctx);
    expect(player).toMatchObject({ id: 'anna', name: 'Anna', favorite: 'lewis-hamilton', points: 300, best: 2, rank: 1, wins: 7, losses: 3, draws: 1, pvpWins: 4, packs: 9, cards: 15 });
    expect(player!.best3).toHaveLength(3);
    expect(player!.friend).toBeUndefined();
    await expect(handle({ action: 'player_stats', player: 'bruno' }, db.as('anna'), ctx)).rejects.toThrow('no_player');
    await expect(handle({ action: 'player_stats', player: 'x y' }, db.as('anna'), ctx)).rejects.toThrow('no_player');
  });
});

describe('limiti di rarità: Ranked e resto del gioco', () => {
  it('fuori dalla Ranked Oro libere e max 2 top; in Ranked i limiti del campionato', async () => {
    const oro = ALL_CARDS.filter((c) => c.rarity === 'oro' && c.kind === 'team').slice(0, 7);
    const plat = ALL_CARDS.filter((c) => c.rarity === 'platino').slice(0, 3);
    expect(deckProblems(oro, CLASSIC, FREE_CAPS)).toEqual([]);
    expect(deckProblems([...oro.slice(0, 4), ...plat], CLASSIC, FREE_CAPS).length).toBeGreaterThan(0);
    expect(deckProblems(oro, CLASSIC, deckCapsOf({})).length).toBeGreaterThan(0);
    // allenamento contro Mastro con 7 Oro anche in OK-Junior
    const bronze = ALL_CARDS.filter((c) => c.rarity === 'bronzo').slice(0, 7);
    const db = memoryStore({ ...starterProgress(seededRng('m')), owned: Object.fromEntries([...oro, ...bronze].map((c) => [c.id, 1])) });
    const start = await call(db.store, { action: 'match_start', deck: oro.map((c) => c.id), daily: false, date: '2026-10-16' });
    expect(start.match).toBeDefined();
  });
});
