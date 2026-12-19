import { CARD_BY_ID, PLAYABLE_CARDS, STATS } from '../game/cards';
import {
  BOOST_PRICE,
  buyBoost,
  buyPack,
  bumpStats,
  spendBoost,
  mergeProgress,
  normalizeProgress,
  openPack,
  spendJolly,
  starterProgress,
  withDecks,
  deckSlots,
  withRankedDecks,
  savedDecks,
  type Progress,
} from '../game/collection';
import { claimMission, dailyChallenge, dailyLoanDeck, dailyPlayed, missionsAfterPack, missionsFor, startDaily, themeMode } from '../game/daily';
import { CLASSIC, decksOverlap, fitsMode, parseMode } from '../game/deckRules';
import { CPU_LEVEL, HAND_SIZE, buildCpuDeck, isCpuLevel, cpuChooseStat, handOf, isAvailable, isJollyKind, matchOutcome, newMatch, passTurn, playHandRound, playRound, type MatchState, type Rng } from '../game/engine';
import { applyMatchEnd, loadMatch, storeMatch, toView, type MatchRewards, type MatchView, type StoredMatch } from '../game/match';
import type { StatKey } from '../types';
import { cardOrThrow, checkDate, GameError, myProgress, validDeck, withProfile, type Ctx } from './common';
import { MAX_REFERRALS, REFERRAL_PACKS } from '../game/ranked';
import { handlePvp } from './pvp';
import { buyAndOpen, buyFromStore, storeFor, storePrice } from '../game/shop';
import type { AccountRow, GameRequest, GameResponse, Store, SupportAnswers, SupportRequestRow, SupportRequestView } from './types';
import {
  cleanNickname,
  hashRecoveryCode,
  newRecoveryCode,
  normalizeRecoveryCode,
  normalizeUsername,
  parseAvatar,
  usernameOf,
  validFavorite,
  type PlayerProfile,
} from '../game/profile';

export * from './types';
import { handleMarket, handleTrade } from './trade';
import { claimLogin } from '../game/loginReward';
import { AD_NONCE, adStatus, claimAd, claimMatchBonus, matchBonusExtra, matchBonusFor } from '../game/adReward';
export { GameError, type Ctx } from './common';
export { PVP_TURN_MS, PVP_REVEAL_MS, NEXT_GAME_MS, PVP_CODE_TTL_MS, ONLINE_MS, normalizeCode, seriesState } from './pvp';

/*
 * Logica del server ("arbitro"). È separata dal database (vedi `Store`) così si può provare con i test.
 * Il telefono chiede un'azione, il server la controlla, la esegue con le regole del gioco e salva.
 * Il telefono non può più modificare da solo collezione, crediti o risultati.
 * La sfida tra amici e gli amici sono in pvp.ts.
 */

// Progressi portati dal telefono: accettati solo se plausibili (null altrimenti).
export function plausibleDevice(guest: Partial<Progress> | undefined): Progress | null {
  if (!guest || typeof guest !== 'object') return null;
  try {
    const p = normalizeProgress(guest);
    const ok =
      Object.keys(p.owned).length <= 150 &&
      Object.values(p.owned).every((n) => Number.isInteger(n) && n >= 1 && n <= 50) &&
      p.credits >= 0 && p.credits <= 1000 &&
      p.packs >= 0 && p.packs <= 20 &&
      p.jolly >= 0 && p.jolly <= 5 &&
      Object.values(p.boosts ?? {}).every((n) => n >= 0 && n <= 3) &&
      p.wins >= 0 && p.wins <= 500;
    return ok ? { ...p, missions: undefined, stats: undefined, ranked: undefined, referrals: undefined, ads: undefined, matchBonus: undefined, news: undefined } : null;
  } catch {
    return null;
  }
}

// primo accesso in assoluto: progressi del telefono (se plausibili) o mazzo iniziale
export const acceptGuest = (guest: Partial<Progress> | undefined, rng: Rng): Progress =>
  plausibleDevice(guest) ?? starterProgress(rng);

// Versione 0 = profilo salvato dalla vecchia app (prima che decidesse il server).
export const LEGACY_VERSION = 0;

// profilo da mandare al telefono (null se l'account non l'ha ancora creato)
const profileOf = (a: AccountRow | null): PlayerProfile | undefined =>
  a?.nickname && a.avatar ? { nickname: a.nickname, avatar: a.avatar, favorite: a.favorite } : undefined;

const formatCode = (raw: string) => {
  const c = normalizeRecoveryCode(raw);
  return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}`;
};

// ---- codice dimenticato: richieste di aiuto all'amministratore ----

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.normalize('NFC').trim().slice(0, max) : '');

function cleanAnswers(raw: unknown): SupportAnswers {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const wins = typeof a.wins === 'number' && Number.isFinite(a.wins) ? Math.max(0, Math.min(100000, Math.round(a.wins))) : null;
  return { favorite: validFavorite(a.favorite), card: text(a.card, 80), wins, avatar: text(a.avatar, 200), note: text(a.note, 300) };
}

// la richiesta con, accanto, i dati veri dell'account: l'amministratore li confronta prima di approvare
async function supportView(store: Store, req: SupportRequestRow): Promise<SupportRequestView> {
  const found = await store.findByUsername(req.username);
  if (!found) return { ...req, account: null };
  const [row, acc] = await Promise.all([store.getProfile(found.id), store.getAccount(found.id)]);
  const progress = normalizeProgress(row?.progress ?? {});
  const words = req.answers.card.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
  const rareCards = Object.keys(progress.owned)
    .map((id) => CARD_BY_ID.get(id))
    .filter((c) => !!c && (c.rarity === 'leggendaria' || c.rarity === 'platino'))
    .map((c) => {
      const name = `${c!.driver.name} · ${c!.team.name}`;
      return { id: c!.id, name, match: words.some((w) => name.toLowerCase().includes(w)) };
    })
    .sort((a, b) => Number(b.match) - Number(a.match) || a.name.localeCompare(b.name))
    .slice(0, 12);
  return { ...req, account: { nickname: acc?.nickname ?? found.nickname, favorite: acc?.favorite ?? null, avatar: acc?.avatar ?? null, wins: progress.wins, rareCards } };
}

// ---- inviti ----

const INVITE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // niente 0/O e 1/I
export const INVITE_CODE_LENGTH = 6;
export const normalizeInvite = (raw: unknown) =>
  typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, INVITE_CODE_LENGTH) : '';

// L'amico ha creato l'account con il codice: chi l'ha invitato riceve i pacchetti (al massimo MAX_REFERRALS amici).
// Un codice sbagliato non blocca la creazione dell'account.
async function rewardReferral(store: Store, ctx: Ctx, raw: string) {
  const code = normalizeInvite(raw);
  if (code.length !== INVITE_CODE_LENGTH) return;
  const inviter = await store.findByInviteCode(code);
  if (!inviter || inviter === store.me.id) return;
  if (!(await store.setInvitedBy(inviter))) return;
  await withProfile(
    store,
    ctx,
    (p) => {
      const n = p.referrals ?? 0;
      if (n >= MAX_REFERRALS) return { progress: p };
      return { progress: { ...p, packs: p.packs + REFERRAL_PACKS, referrals: n + 1 } };
    },
    inviter,
  );
}

// Accesso da un altro dispositivo: username + codice di recupero. Il dispositivo viene collegato all'account
// (le carte restano dove sono). Per gli account senza nickname (vecchio accesso con Google) basta il codice.
async function login(store: Store, username: string | null, code: string): Promise<GameResponse> {
  const found = typeof code === 'string' ? await store.findByRecovery(await hashRecoveryCode(code)) : null;
  if (!found) throw new GameError('bad_login', 404);
  if (found.nickname && username !== null && usernameOf(found.nickname) !== normalizeUsername(username))
    throw new GameError('bad_login', 404);
  await store.linkDevice(found.id);
  const row = await store.getProfile(found.id);
  if (!row) throw new GameError('bad_login', 404);
  const profile = profileOf(await store.getAccount(found.id));
  return { progress: normalizeProgress(row.progress), profile, needsProfile: !profile, account: found.id };
}

export async function handle(req: GameRequest, store: Store, ctx: Ctx): Promise<GameResponse> {
  const pvp = await handlePvp(req, store, ctx);
  if (pvp) return pvp;
  const trade = await handleTrade(req, store, ctx);
  if (trade) return trade;
  const mk = await handleMarket(req, store, ctx);
  if (mk) return mk;
  switch (req.action) {
    case 'sync': {
      const row = await store.getProfile();
      const account = row ? await store.getAccount() : null;
      if (account?.movedTo) throw new GameError('account_moved', 409); // le carte sono passate a un altro account
      const id = store.me.id;
      if (row && row.version === LEGACY_VERSION) {
        // passaggio dalla vecchia app: un'ultima volta si uniscono i dati del telefono a quelli online
        // (come faceva la vecchia app), poi decide solo il server
        const server = normalizeProgress(row.progress);
        const device = plausibleDevice(req.guest);
        const merged = device ? mergeProgress(server, device) : server;
        const progress = { ...merged, updatedAt: Date.now() };
        const saved = (await store.putProfile(progress, row.version)) ? progress : normalizeProgress((await store.getProfile())!.progress);
        return { progress: saved, profile: profileOf(account), needsProfile: !profileOf(account), account: id };
      }
      // account ripreso con il codice ma ancora senza nickname e avatar: il telefono li fa completare
      if (row) {
        const rank = profileOf(account) ? ((await store.rankedRanks([id], ctx.today))[id] ?? null) : null;
        return { progress: normalizeProgress(row.progress), profile: profileOf(account), needsProfile: !profileOf(account), account: id, rank, ...((await store.isAdmin()) ? { admin: true } : {}), ...(store.devAccounts().includes(id) ? { dev: true } : {}), ...(store.playerTags()[id] ? { tag: store.playerTags()[id] } : {}) };
      }
      // nessun profilo: il telefono chiede nickname, avatar e pilota preferito (profile_create)
      return { needsProfile: true };
    }

    case 'profile_create': {
      // app vecchie: "recupera con il codice" = accesso con il solo codice (il codice non cambia)
      if (req.recover) return { ...(await login(store, null, req.recover)), recoveryCode: formatCode(req.recover) };
      if (await store.getProfile()) throw new GameError('has_profile', 409);
      const nickname = cleanNickname(req.nickname);
      if (!nickname) throw new GameError('bad_nickname');
      const avatar = parseAvatar(req.avatar);
      if (!avatar) throw new GameError('bad_avatar');
      const favorite = validFavorite(req.favorite);
      if (await store.nicknameTaken(nickname)) throw new GameError('nickname_taken', 409);
      // il codice di recupero nasce qui e resta lo stesso per sempre: è la password dell'account
      const recoveryCode = newRecoveryCode();
      const recoveryHash = await hashRecoveryCode(recoveryCode);
      // profilo nuovo, dai progressi del dispositivo (se plausibili) o dal mazzo iniziale
      const progress = { ...acceptGuest(req.guest, ctx.rng), updatedAt: Date.now() };
      if (!(await store.createProfile({ progress, nickname, avatar, favorite, recoveryHash }))) {
        throw new GameError((await store.nicknameTaken(nickname)) ? 'nickname_taken' : 'has_profile', 409);
      }
      // iscritto con il codice invito di un amico: lui riceve i pacchetti (una volta sola per account nuovo)
      if (typeof req.referral === 'string') await rewardReferral(store, ctx, req.referral);
      const row = await store.getProfile();
      if (!row) throw new GameError('busy', 409);
      const profile = profileOf(await store.getAccount());
      return { progress: normalizeProgress(row.progress), profile, needsProfile: !profile, recoveryCode, account: store.me.id };
    }

    case 'login':
      return login(store, req.username, req.code);

    case 'invite_code': {
      const p = await myProgress(store);
      let code = await store.getInviteCode();
      for (let i = 0; !code && i < 6; i++) {
        const next = Array.from({ length: INVITE_CODE_LENGTH }, () => INVITE_CHARS[Math.floor(ctx.rng() * INVITE_CHARS.length)]).join('');
        if (await store.setInviteCode(next)) code = next;
      }
      if (!code) throw new GameError('busy', 409);
      return { inviteCode: code, referrals: p.referrals ?? 0 };
    }

    case 'logout':
      await store.linkDevice(null);
      return {};

    case 'play_games': {
      // Il codice arriva dall'app Android; solo il server, con Google, sa a quale giocatore appartiene.
      const player = typeof req.code === 'string' && req.code ? await store.playGamesPlayer(req.code) : null;
      if (!player) throw new GameError('bad_play_games', 401);
      const owner = await store.findByPlayGames(player);
      const mine = await store.getProfile();
      if (owner && owner !== store.me.id) {
        // questo dispositivo ha già un suo account: non si cambia da soli
        if (mine) return { playGames: 'other', account: store.me.id };
        // telefono nuovo o app reinstallata: si rientra nell'account collegato a Play Giochi
        await store.linkDevice(owner);
        const row = await store.getProfile(owner);
        if (!row) throw new GameError('bad_play_games', 401);
        const profile = profileOf(await store.getAccount(owner));
        return { progress: normalizeProgress(row.progress), profile, needsProfile: !profile, account: owner, playGames: 'signed_in' };
      }
      if (owner) return { playGames: 'linked', account: owner };
      if (!mine) return { playGames: 'unlinked' }; // si collega dopo aver creato il profilo
      await store.setPlayGames(player);
      return { playGames: 'linked', account: store.me.id };
    }

    case 'profile_update': {
      const account = await store.getAccount();
      if (!account) throw new GameError('no_profile', 409);
      const fields: { nickname?: string; avatar?: NonNullable<AccountRow['avatar']>; favorite?: string | null } = {};
      if (req.nickname !== undefined) {
        const nickname = cleanNickname(req.nickname);
        if (!nickname) throw new GameError('bad_nickname');
        // lo username segue il nickname: deve restare libero
        if (usernameOf(nickname) !== usernameOf(account.nickname ?? '') && (await store.nicknameTaken(nickname)))
          throw new GameError('nickname_taken', 409);
        fields.nickname = nickname;
      }
      if (req.avatar !== undefined) {
        const avatar = parseAvatar(req.avatar);
        if (!avatar) throw new GameError('bad_avatar');
        fields.avatar = avatar;
      }
      if (req.favorite !== undefined) fields.favorite = validFavorite(req.favorite);
      await store.updateAccount(fields);
      return { profile: profileOf(await store.getAccount()) };
    }

    case 'recovery_new':
      // il codice di recupero è la password dell'account: non cambia mai
      throw new GameError('code_permanent');

    case 'admin_reset_code': {
      // chi ha dimenticato il codice lo chiede all'amministratore: il vecchio smette di funzionare
      if (!(await store.isAdmin())) throw new GameError('forbidden', 403);
      const target = await store.findByUsername(normalizeUsername(req.username));
      if (!target) throw new GameError('no_account', 404);
      const code = newRecoveryCode();
      await store.setRecoveryHash(target.id, await hashRecoveryCode(code));
      return { recoveryCode: code, target: target.nickname ?? normalizeUsername(req.username) };
    }

    case 'support_request': {
      const username = normalizeUsername(req.username).slice(0, 40);
      const email = text(req.email, 254);
      const answers = cleanAnswers(req.answers);
      if (username.length < 3) throw new GameError('bad_username');
      if (!EMAIL_RE.test(email)) throw new GameError('bad_email');
      if (!answers.favorite && !answers.card && answers.wins === null) throw new GameError('support_empty');
      if (!(await store.createSupportRequest({ username, email, answers }))) throw new GameError('support_pending', 409);
      return {};
    }

    case 'admin_players': {
      if (!(await store.isAdmin())) throw new GameError('forbidden', 403);
      const players = await store.adminPlayers(Date.now() - 24 * 3_600_000);
      return { adminPlayers: players.sort((a, b) => b.lastSeen - a.lastSeen) };
    }

    case 'support_list': {
      if (!(await store.isAdmin())) throw new GameError('forbidden', 403);
      const rows = await store.listSupportRequests();
      return { supportRequests: await Promise.all(rows.map((r) => supportView(store, r))) };
    }

    case 'support_resolve': {
      if (!(await store.isAdmin())) throw new GameError('forbidden', 403);
      const request = typeof req.id === 'string' ? await store.takeSupportRequest(req.id) : null;
      if (!request) throw new GameError('no_request', 404);
      if (!req.approve) return { email: request.email, username: request.username };
      const target = await store.findByUsername(request.username);
      if (!target) throw new GameError('no_account', 404);
      const code = newRecoveryCode();
      await store.setRecoveryHash(target.id, await hashRecoveryCode(code));
      return { recoveryCode: code, target: target.nickname ?? request.username, username: request.username, email: request.email };
    }

    case 'account_delete':
      if (req.confirm !== true) throw new GameError('bad_request');
      await store.deleteAccount();
      return { deleted: true };

    case 'set_decks':
      return withProfile(store, ctx, (p) => {
        const base = withDecks(p, Array.isArray(req.decks) ? req.decks : [], req.active);
        // i 2 mazzi della Ranked (app nuove): a parte, fuori dalla regola dei mazzi diversi
        const next = req.ranked !== undefined ? withRankedDecks(base, req.ranked, req.rankedActive) : base;
        // i mazzi devono restare diversi tra loro; si accettano però i passi che sistemano mazzi già troppo simili
        const overlap = decksOverlap(savedDecks(next));
        if (overlap > 0 && overlap > decksOverlap(savedDecks(p))) throw new GameError('decks_similar');
        return { progress: next };
      });

    case 'set_deck':
      return withProfile(store, ctx, (p) => {
        const deck = (Array.isArray(req.deck) ? req.deck : []).filter((id) => typeof id === 'string' && p.owned[id]).slice(0, STATS.length);
        return { progress: { ...p, deck } };
      });

    case 'open_pack': {
      // giorno del telefono (per le missioni), se plausibile
      const day = req.date ?? ctx.today;
      checkDate(day, ctx.today);
      return withProfile(store, ctx, (p) => {
        const res = openPack(p, ctx.rng);
        if (!res) throw new GameError('no_packs');
        return {
          progress: { ...res.progress, missions: missionsAfterPack(missionsFor(res.progress.missions, res.progress.owned, day)) },
          pack: {
            added: res.added.map((a) => ({ card: a.card.id, duplicate: a.duplicate, credits: a.credits })),
            unlockedCareers: res.unlockedCareers.map((c) => c.id),
            jolly: !!res.jolly,
          },
        };
      });
    }

    case 'buy_pack': {
      // Classico: va tra i pacchetti da aprire. Premium e Scuderia: si aprono subito.
      if (!req.kind || req.kind === 'classic')
        return withProfile(store, ctx, (p) => {
          const next = buyPack(p);
          if (!next) throw new GameError('not_enough_credits');
          return { progress: next };
        });
      const kind = req.kind;
      if (kind !== 'premium' && kind !== 'team') throw new GameError('unknown_pack');
      const day = req.date ?? ctx.today;
      checkDate(day, ctx.today);
      return withProfile(store, ctx, (p) => {
        const res = buyAndOpen(p, kind, day, ctx.rng);
        if (!res) throw new GameError('not_enough_credits');
        return {
          progress: { ...res.progress, missions: missionsAfterPack(missionsFor(res.progress.missions, res.progress.owned, day)) },
          pack: {
            added: res.added.map((a) => ({ card: a.card.id, duplicate: a.duplicate, credits: a.credits })),
            unlockedCareers: res.unlockedCareers.map((c) => c.id),
            jolly: !!res.jolly,
          },
        };
      });
    }

    case 'store': {
      // le card del giorno: si scelgono la prima volta che si apre il negozio e restano fisse
      checkDate(req.date, ctx.today);
      const row = await store.getProfile();
      if (!row) throw new GameError('no_profile', 409);
      const current = normalizeProgress(row.progress);
      if (current.store?.date === req.date) return { progress: current };
      return withProfile(store, ctx, (p) => ({ progress: { ...p, store: storeFor(p.store, p.owned, req.date) } }));
    }

    case 'buy_store': {
      checkDate(req.date, ctx.today);
      const card = cardOrThrow(req.card);
      return withProfile(store, ctx, (p) => {
        const res = buyFromStore(p, card.id, req.date);
        if (!res) throw new GameError(p.credits < storePrice(card) ? 'not_enough_credits' : 'cannot_buy');
        return { progress: res.progress, unlockedCareers: res.unlockedCareers.map((c) => c.id) };
      });
    }

    case 'use_jolly': {
      const card = cardOrThrow(req.card);
      return withProfile(store, ctx, (p) => {
        const res = spendJolly(p, card);
        if (!res) throw new GameError('cannot_use_jolly');
        return { progress: res.progress, unlockedCareers: res.unlockedCareers.map((c) => c.id) };
      });
    }

    case 'buy_boost': {
      if (!isJollyKind(req.kind)) throw new GameError('bad_jolly');
      const kind = req.kind;
      return withProfile(store, ctx, (p) => {
        const next = buyBoost(p, kind);
        if (!next) throw new GameError(p.credits < BOOST_PRICE ? 'not_enough_credits' : 'boost_max');
        return { progress: next };
      });
    }

    case 'login_reward':
      checkDate(req.date, ctx.today);
      return withProfile(store, ctx, (p) => {
        const res = claimLogin(p, req.date);
        if (!res) throw new GameError('login_claimed');
        return { progress: res.progress };
      });

    // video con premio: si paga solo se Google ha confermato al server la visione con questo codice
    case 'ad_reward': {
      checkDate(req.date, ctx.today);
      if (typeof req.nonce !== 'string' || !AD_NONCE.test(req.nonce)) throw new GameError('bad_ad');
      if (!adStatus(await myProgress(store), req.date).left) throw new GameError('ads_limit');
      if (!(await store.claimAdView(req.nonce))) throw new GameError('ad_not_verified', 409);
      return withProfile(store, ctx, (p) => {
        const next = claimAd(p, req.date);
        if (!next) throw new GameError('ads_limit');
        return { progress: next };
      });
    }

    // video a fine gara: moltiplica le monete dell'ultima gara (una volta sola), dopo la conferma di Google
    case 'ad_match_bonus': {
      checkDate(req.date, ctx.today);
      if (typeof req.nonce !== 'string' || !AD_NONCE.test(req.nonce)) throw new GameError('bad_ad');
      if (!matchBonusExtra(await myProgress(store))) throw new GameError('no_match_bonus');
      if (!(await store.claimAdView(req.nonce))) throw new GameError('ad_not_verified', 409);
      let extra = 0;
      const res = await withProfile(store, ctx, (p) => {
        const got = claimMatchBonus(p);
        if (!got) throw new GameError('no_match_bonus');
        extra = got.extra;
        return { progress: got.progress };
      });
      return { ...res, credits: extra };
    }

    case 'claim_mission':
      checkDate(req.date, ctx.today);
      return withProfile(store, ctx, (p) => {
        const missions = missionsFor(p.missions, p.owned, req.date);
        const { missions: next, credits } = claimMission(missions, req.index);
        if (!credits) throw new GameError('mission_not_ready');
        return { progress: bumpStats({ ...p, missions: next, credits: p.credits + credits }, { missions: 1 }), credits };
      });

    case 'match_start': {
      checkDate(req.date, ctx.today);
      let view: MatchView | null = null;
      let stored: StoredMatch | null = null;
      // Modalità: la manda solo l'app aggiornata. Per la sfida del giorno la decide il server dal tema;
      // le versioni vecchie dell'app (senza modalità) giocano con le regole classiche.
      const sent = req.mode !== undefined;
      const daily = req.daily ? dailyChallenge(req.date) : null;
      const mode = daily ? (sent ? themeMode(daily.theme) : CLASSIC) : sent ? parseMode(req.mode) : CLASSIC;
      if (!mode) throw new GameError('bad_mode');
      if (req.level !== undefined && !isCpuLevel(req.level)) throw new GameError('bad_level');
      // livello della CPU: solo nelle partite veloci (la sfida del giorno ha un mazzo CPU fisso)
      const level = daily ? undefined : req.level;
      const res = await withProfile(store, ctx, (p) => {
        const ids = Array.isArray(req.deck) ? req.deck : [];
        // sfida del giorno senza abbastanza card del tema: mazzo in prestito, deciso dal server
        const deck = daily && req.loan ? dailyLoanDeck(daily) : validDeck(ids, p, mode);
        if (daily && dailyPlayed(p.daily, req.date)) throw new GameError('daily_played');
        const pool = PLAYABLE_CARDS.filter((c) => fitsMode(mode, c));
        const cpu = daily ? daily.cpuDeck : buildCpuDeck(deck, ctx.rng, pool, CPU_LEVEL[level ?? 'normal'].candidates);
        // modalità Strategica (mano di carte): solo nelle partite veloci, non nella sfida del giorno
        const state = newMatch(deck, cpu, ctx.rng, 'player', req.hand && !daily ? HAND_SIZE : undefined, level);
        view = toView(state);
        stored = storeMatch(state); // la partita si crea dopo aver salvato il profilo
        // il mazzo si ricorda solo nella partita classica (gli altri sono mazzi a tema, da una volta)
        const slot = req.slot ?? p.activeDeck ?? 0;
        const decks = mode.kind === 'classic' ? withDecks(p, deckSlots(p).map((d, i) => (i === slot ? ids : d)), slot) : p;
        // il mazzo giocato diventa quello dello slot: non deve rendere i 3 mazzi più simili di prima
        // (l'app nuova blocca già prima; i mazzi vecchi, salvati prima della regola, si possono ancora giocare)
        if (mode.kind === 'classic' && decksOverlap(savedDecks(decks)) > decksOverlap(savedDecks(p)))
          throw new GameError('decks_similar');
        return {
          progress: { ...decks, daily: daily ? startDaily(p.daily, req.date) : p.daily },
        };
      });
      const matchId = await store.createMatch({ state: stored!, daily: !!req.daily, date: req.date, finished: false });
      return { ...res, match: matchId, view: view! };
    }

    case 'match_play': {
      const rec = await store.getMatch(req.match);
      if (!rec) throw new GameError('no_match', 404);
      if (rec.finished) throw new GameError('match_finished');
      const state = loadMatch(rec.state);
      if (matchOutcome(state)) throw new GameError('match_finished');
      const validStat = (k: unknown): k is StatKey => typeof k === 'string' && STATS.some((s) => s.key === k) && isAvailable(state, k as StatKey);
      let next: MatchState;
      if (state.hand) {
        // modalità Strategica: carta scelta dalla mano (+ metrica se tocca a te) e, se vuoi, un jolly di gara
        const card = req.card ?? 0;
        if (!Number.isInteger(card) || card < 0 || card >= handOf(state, 'player').length) throw new GameError('bad_card');
        if (state.chooser === 'player' && !validStat(req.stat)) throw new GameError('bad_stat');
        const jolly = req.jolly;
        if (jolly !== undefined && (!isJollyKind(jolly) || state.jollyUsed)) throw new GameError('bad_jolly');
        next = playHandRound(state, { stat: req.stat, card, jolly }, ctx.rng);
        // il jolly si toglie dall'inventario prima di salvare il round
        if (jolly) {
          const spent = await withProfile(store, ctx, (p) => {
            const after = spendBoost(p, jolly);
            if (!after) throw new GameError('no_jolly');
            return { progress: after };
          });
          if (!matchOutcome(next)) {
            const ok = await store.updateMatch(req.match, { ...rec, state: storeMatch(next), finished: false }, state.round);
            if (!ok) throw new GameError('busy', 409);
            return { view: toView(next), progress: spent.progress };
          }
        }
      } else {
        let stat: StatKey;
        if (state.chooser === 'player') {
          if (!validStat(req.stat)) throw new GameError('bad_stat');
          stat = req.stat;
        } else stat = cpuChooseStat(state); // la CPU sceglie sul server: il telefono non vede le sue carte
        next = playRound(state, stat);
      }
      const finished = !!matchOutcome(next);
      const ok = await store.updateMatch(req.match, { ...rec, state: storeMatch(next), finished }, state.round);
      if (!ok) throw new GameError('busy', 409);
      if (!finished) return { view: toView(next) };
      let rewards: MatchRewards | undefined;
      const res = await withProfile(store, ctx, (p) => {
        const end = applyMatchEnd(p, next, rec.date, { daily: rec.daily });
        rewards = end.rewards;
        return { progress: { ...end.progress, matchBonus: matchBonusFor(end.rewards.credits, false) } };
      });
      return { ...res, view: toView(next), rewards };
    }

    case 'match_pass': {
      // tempo scaduto: la scelta di questo round passa alla CPU
      const rec = await store.getMatch(req.match);
      if (!rec) throw new GameError('no_match', 404);
      if (rec.finished) throw new GameError('match_finished');
      const state = loadMatch(rec.state);
      if (matchOutcome(state)) throw new GameError('match_finished');
      if (state.chooser !== 'player' || state.passed) throw new GameError('not_your_turn', 409);
      const next = passTurn(state);
      if (!(await store.updateMatch(req.match, { ...rec, state: storeMatch(next) }, state.round))) throw new GameError('busy', 409);
      return { view: toView(next) };
    }

    case 'match_quit': {
      const rec = await store.getMatch(req.match);
      if (rec && !rec.finished) await store.updateMatch(req.match, { ...rec, finished: true }, rec.state.round);
      return {};
    }

    default:
      throw new GameError('unknown_action');
  }
}
