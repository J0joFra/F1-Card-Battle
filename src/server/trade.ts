import { CARD_BY_ID } from '../game/cards';
import { normalizeProgress } from '../game/collection';
import {
  applyFill,
  applyTrade,
  fillProblem,
  MARKET_OPEN_MAX,
  MARKET_REWARD,
  MARKET_TTL_MS,
  marketFillsToday,
  offerProblem,
  TRADE_FRIEND_MS,
  TRADE_PENDING_MAX,
  TRADE_TTL_MS,
  tradeOptions,
  tradeProblem,
  tradesToday,
} from '../game/trade';
import type { Card, Rarity } from '../types';
import { cardOrThrow, checkDate, GameError, myProgress, nowOf, type Ctx } from './common';
import type { GameRequest, GameResponse, MarketInfo, MarketOffer, OfferRecord, Store, TradeRecord, TradeView } from './types';

/*
 * Scambi tra amici (regole in game/trade.ts). Il server controlla tutto due volte: quando la proposta
 * nasce e quando l'amico la accetta; lo scambio vero salva i due profili insieme, o nessuno dei due.
 */

const ID = /^[0-9a-z-]{1,64}$/i;
const RARITY_ORDER: Record<Rarity, number> = { leggendaria: 7, platino: 6, oro: 5, pioniere: 4, classica: 3, argento: 2, bronzo: 1 };
const byValue = (a: Card, b: Card) => RARITY_ORDER[b.rarity] - RARITY_ORDER[a.rarity] || b.ovr - a.ovr || a.id.localeCompare(b.id);
const MAX_RETRIES = 4;

function friendId(v: unknown) {
  if (typeof v !== 'string' || !ID.test(v)) throw new GameError('bad_friend');
  return v;
}

// amici da abbastanza tempo per scambiare? restituisce da quando si può
async function readyAt(store: Store, friend: string) {
  const since = await store.friendSince(friend);
  if (since === null) throw new GameError('not_friend', 403);
  return since + TRADE_FRIEND_MS;
}

async function profileOf(store: Store, uid: string) {
  const row = await store.getProfile(uid);
  if (!row) throw new GameError('no_profile', 409);
  return { progress: normalizeProgress(row.progress), version: row.version };
}

// proposte in attesa che ti riguardano, ancora valide e con un amico (nome dall'elenco amici)
async function myTrades(store: Store, now: number): Promise<TradeView[]> {
  const me = store.me.id;
  const pending = (await store.pendingTrades()).filter((t) => now - t.createdAt < TRADE_TTL_MS);
  if (!pending.length) return [];
  const names = new Map((await store.listFriends()).map((f) => [f.id, f.name]));
  return pending
    .filter((t) => names.has(t.from === me ? t.to : t.from))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((t) => {
      const incoming = t.to === me;
      const friend = incoming ? t.from : t.to;
      // dal tuo punto di vista: give è quello che cedi, want quello che ricevi
      return {
        id: t.id,
        incoming,
        friend,
        friendName: names.get(friend) ?? null,
        give: incoming ? t.want : t.give,
        want: incoming ? t.give : t.want,
        expiresAt: t.createdAt + TRADE_TTL_MS,
      };
    });
}

async function loadTrade(store: Store, id: unknown, now: number): Promise<TradeRecord> {
  if (typeof id !== 'string' || !ID.test(id)) throw new GameError('no_trade', 404);
  const t = await store.getTrade(id);
  if (!t || t.status !== 'pending' || now - t.createdAt >= TRADE_TTL_MS) throw new GameError('no_trade', 404);
  return t;
}

// bacheca: le offerte recenti che ti riguardano restano visibili un giorno (per vedere chi ti ha dato la carta)
const MARKET_MINE_MS = 24 * 3_600_000;
const MARKET_LIST_MAX = 60;

async function market(store: Store, now: number, date: string): Promise<MarketInfo> {
  const me = store.me.id;
  const alive = (o: OfferRecord) => o.status === 'open' && now - o.createdAt < MARKET_TTL_MS;
  const mine = (await store.myOffers(now - MARKET_MINE_MS)).filter((o) => alive(o) || o.status === 'done');
  const others = (await store.openOffers(now - MARKET_TTL_MS, MARKET_LIST_MAX)).filter((o) => o.owner !== me && alive(o));
  const ids = [...new Set([...mine, ...others].flatMap((o) => [o.owner, o.taker]).filter((x): x is string => !!x && x !== me))];
  const names = ids.length ? await store.playerNames(ids) : {};
  const friends = new Set((await store.listFriends()).map((f) => f.id));
  const view = (o: OfferRecord): MarketOffer => {
    const other = o.owner === me ? o.taker : o.owner;
    return {
      id: o.id,
      mine: o.owner === me,
      owner: o.owner,
      ownerName: o.owner === me ? store.me.name : (names[o.owner]?.name ?? null),
      avatar: o.owner === me ? null : (names[o.owner]?.avatar ?? null),
      give: o.give,
      wants: o.wants,
      expiresAt: o.createdAt + MARKET_TTL_MS,
      status: o.status === 'done' ? 'done' : 'open',
      ...(o.status === 'done' ? { taker: o.taker, takerName: o.taker && o.taker !== me ? (names[o.taker]?.name ?? null) : store.me.name, got: o.got } : {}),
      ...(other ? { friend: friends.has(other) } : {}),
      ...(o.owner !== me && store.devAccounts().includes(o.owner) ? { ownerDev: true } : {}),
      ...(o.owner !== me && store.playerTags()[o.owner] ? { ownerTag: store.playerTags()[o.owner] } : {}),
    };
  };
  const byNew = (a: OfferRecord, b: OfferRecord) => b.createdAt - a.createdAt;
  const progress = await myProgress(store);
  return {
    offers: [...mine.sort(byNew), ...others.sort(byNew)].map(view),
    fillsToday: marketFillsToday(progress, date),
  };
}

async function loadOffer(store: Store, id: unknown, now: number): Promise<OfferRecord> {
  if (typeof id !== 'string' || !ID.test(id)) throw new GameError('mk_gone', 404);
  const o = await store.getOffer(id);
  if (!o || o.status !== 'open' || now - o.createdAt >= MARKET_TTL_MS) throw new GameError('mk_gone', 404);
  return o;
}

export async function handleMarket(req: GameRequest, store: Store, ctx: Ctx): Promise<GameResponse | null> {
  const now = nowOf(ctx);
  const me = store.me.id;
  switch (req.action) {
    case 'market_list':
      checkDate(req.date, ctx.today);
      return { market: await market(store, now, req.date) };

    case 'market_offer': {
      checkDate(req.date, ctx.today);
      const give = cardOrThrow(req.give);
      if (!Array.isArray(req.wants)) throw new GameError('trade_bad_card');
      const wants = req.wants.slice(0, 4).map((id) => cardOrThrow(id));
      const open = (await store.myOffers(now - MARKET_TTL_MS)).filter((o) => o.owner === me && o.status === 'open' && now - o.createdAt < MARKET_TTL_MS);
      if (open.some((o) => o.give === give.id)) throw new GameError('mk_same_card');
      if (open.length >= MARKET_OPEN_MAX) throw new GameError('mk_open_max');
      const problem = offerProblem(await myProgress(store), give, wants);
      if (problem) throw new GameError(problem);
      await store.createOffer({ owner: me, give: give.id, wants: wants.map((c) => c.id) });
      return { market: await market(store, now, req.date) };
    }

    case 'market_cancel': {
      checkDate(req.date, ctx.today);
      const o = await loadOffer(store, req.offer, now);
      if (o.owner !== me) throw new GameError('mk_gone', 404);
      await store.closeOffer(o.id);
      return { market: await market(store, now, req.date) };
    }

    case 'market_fill': {
      checkDate(req.date, ctx.today);
      const o = await loadOffer(store, req.offer, now);
      if (o.owner === me) throw new GameError('mk_own');
      if (typeof req.want !== 'string' || !o.wants.includes(req.want)) throw new GameError('trade_bad_card');
      const give = CARD_BY_ID.get(o.give);
      const want = CARD_BY_ID.get(req.want);
      if (!give || !want) {
        await store.closeOffer(o.id);
        throw new GameError('mk_gone', 404);
      }
      for (let i = 0; i < MAX_RETRIES; i++) {
        const owner = await profileOf(store, o.owner);
        const taker = await profileOf(store, me);
        const problem = fillProblem(owner.progress, taker.progress, give, want, req.date);
        if (problem) {
          if (problem === 'mk_gone') await store.closeOffer(o.id); // chi offriva non ha più il doppione
          throw new GameError(problem, problem === 'mk_gone' ? 404 : 400);
        }
        const done = applyFill(owner.progress, taker.progress, give, want, req.date, now);
        const saved = await store.completeOffer(
          o.id,
          want.id,
          { uid: o.owner, progress: done.owner.progress, version: owner.version },
          { uid: me, progress: done.taker.progress, version: taker.version },
        );
        if (saved)
          return {
            progress: done.taker.progress,
            unlockedCareers: done.taker.unlockedCareers.map((c) => c.id),
            marketReward: MARKET_REWARD,
            market: await market(store, now, req.date),
          };
        // un profilo è cambiato nel frattempo (o l'offerta non è più aperta): si ricontrolla
        await loadOffer(store, o.id, now);
      }
      throw new GameError('busy', 409);
    }

    case 'friend_add_offer': {
      // dalla bacheca si può aggiungere chi ha messo un'offerta, o chi ha concluso la tua
      if (typeof req.offer !== 'string' || !ID.test(req.offer)) throw new GameError('mk_gone', 404);
      const o = await store.getOffer(req.offer);
      if (!o || o.status === 'cancelled' || now - o.createdAt >= MARKET_MINE_MS) throw new GameError('mk_gone', 404);
      const other = o.owner === me ? o.taker : o.status === 'open' || o.taker === me ? o.owner : null;
      if (!other || other === me) throw new GameError('mk_gone', 404);
      await store.addFriend(other);
      return {};
    }

    default:
      return null;
  }
}

export async function handleTrade(req: GameRequest, store: Store, ctx: Ctx): Promise<GameResponse | null> {
  const now = nowOf(ctx);
  const me = store.me.id;
  switch (req.action) {
    case 'trade_options': {
      checkDate(req.date, ctx.today);
      const friend = friendId(req.friend);
      const ready = await readyAt(store, friend);
      const [mine, theirs] = [await myProgress(store), (await profileOf(store, friend)).progress];
      const o = tradeOptions(mine, theirs);
      return {
        tradeOptions: {
          mine: o.mine.sort(byValue).map((c) => c.id),
          theirs: o.theirs.sort(byValue).map((c) => c.id),
          readyAt: ready,
          today: tradesToday(mine, req.date),
        },
        trades: await myTrades(store, now),
      };
    }

    case 'trade_propose': {
      checkDate(req.date, ctx.today);
      const friend = friendId(req.friend);
      if (friend === me) throw new GameError('bad_friend');
      if ((await readyAt(store, friend)) > now) throw new GameError('trade_too_soon');
      const give = cardOrThrow(req.give);
      const want = cardOrThrow(req.want);
      const open = (await store.pendingTrades()).filter((t) => t.from === me && now - t.createdAt < TRADE_TTL_MS);
      // la stessa proposta già aperta: non se ne crea un'altra
      if (!open.some((t) => t.to === friend && t.give === give.id && t.want === want.id)) {
        if (open.length >= TRADE_PENDING_MAX) throw new GameError('trade_pending_max');
        const problem = tradeProblem(await myProgress(store), (await profileOf(store, friend)).progress, give, want, req.date);
        if (problem) throw new GameError(problem);
        await store.createTrade({ from: me, to: friend, give: give.id, want: want.id });
      }
      return { trades: await myTrades(store, now) };
    }

    case 'trade_list':
      return { trades: await myTrades(store, now) };

    case 'trade_decline':
    case 'trade_cancel': {
      const t = await loadTrade(store, req.trade, now);
      const mineToClose = req.action === 'trade_decline' ? t.to === me : t.from === me;
      if (!mineToClose) throw new GameError('no_trade', 404);
      await store.closeTrade(t.id, req.action === 'trade_decline' ? 'declined' : 'cancelled');
      return { trades: await myTrades(store, now) };
    }

    case 'trade_accept': {
      checkDate(req.date, ctx.today);
      const t = await loadTrade(store, req.trade, now);
      if (t.to !== me) throw new GameError('no_trade', 404);
      if ((await readyAt(store, t.from)) > now) throw new GameError('trade_too_soon');
      const give = CARD_BY_ID.get(t.give);
      const want = CARD_BY_ID.get(t.want);
      if (!give || !want) {
        await store.closeTrade(t.id, 'cancelled');
        throw new GameError('trade_bad_card');
      }
      for (let i = 0; i < MAX_RETRIES; i++) {
        const from = await profileOf(store, t.from);
        const to = await profileOf(store, me);
        const problem = tradeProblem(from.progress, to.progress, give, want, req.date);
        if (problem) {
          // non più possibile (carta ceduta o già ottenuta in altro modo): la proposta si chiude.
          // Il limite di oggi invece passa: la proposta resta per domani (finché non scade).
          if (problem !== 'trade_daily_limit') await store.closeTrade(t.id, 'cancelled');
          throw new GameError(problem);
        }
        const done = applyTrade(from.progress, to.progress, give, want, req.date, now);
        const saved = await store.completeTrade(
          t.id,
          { uid: t.from, progress: done.from.progress, version: from.version },
          { uid: me, progress: done.to.progress, version: to.version },
        );
        if (saved)
          return {
            progress: done.to.progress,
            unlockedCareers: done.to.unlockedCareers.map((c) => c.id),
            trades: await myTrades(store, now),
          };
        // un profilo è cambiato nel frattempo (o la proposta non è più in attesa): si ricontrolla
        await loadTrade(store, t.id, now);
      }
      throw new GameError('busy', 409);
    }

    default:
      return null;
  }
}
