import { CARD_BY_ID, PLAYABLE_CARDS, STATS } from '../game/cards';
import { boostsOf, collectionSize, deckCapsOf, normalizeProgress, rankedDeckIds, seriesDecks, spendBoost, TOTAL_CARDS } from '../game/collection';
import type { MatchRewards } from '../game/match';
import { applyRanked, BOT_AFTER_MS, firstLeader, QUEUE_FRESH_MS, QUEUE_WINDOW, RANKED_MIN_ROUNDS, RANKED_SAME_OPPONENT, leagueOf, leagueRange, rankedOf } from '../game/ranked';
import {
  availableStats,
  autoMove,
  bestStat,
  buildCpuDeck,
  cpuPickCard,
  handOf,
  commitMove,
  currentCards,
  HAND_SIZE,
  isJollyKind,
  jollyUsedBy,
  resolveCommitted,
  isAvailable,
  matchOutcome,
  newMatch,
  passTurn,
  playRound,
  TURN_SECONDS,
  type MatchState,
  type Side,
} from '../game/engine';
import { applyMatchEnd, flipMatch, loadMatch, storeMatch, toView } from '../game/match';
import { matchBonusFor } from '../game/adReward';
import { inviteReward, markNewsSeen, newsOf } from '../game/news';
import { cardOrThrow, checkDate, GameError, myProgress, nowOf, validDeck, withProfile, type Ctx } from './common';
import type { GameRequest, GameResponse, Outcome, PvpInfo, PvpRecord, QueueRow, Store } from './types';

/*
 * Sfida tra amici, al meglio di 3: la partita N si gioca con il mazzo salvato N di ognuno.
 * Vince la serie chi vince 2 partite. Il server fa da arbitro: i telefoni vedono solo la loro parte.
 */

// Tempo per scegliere la metrica, più un margine per guardare il risultato del round e per la rete.
// Scaduto, il server gioca la metrica migliore della card di chi doveva scegliere.
export const PVP_TURN_MS = (TURN_SECONDS + 15) * 1000;
export const NEXT_GAME_MS = 20_000; // pausa tra una partita e l'altra della serie
export const PVP_REVEAL_MS = 3000; // dopo una mossa, il risultato resta a schermo (uguale in MatchScreen)
export const PVP_CODE_TTL_MS = 15 * 60_000; // una sfida non accettata scade dopo 15 minuti
export const ONLINE_MS = 75_000; // "online" se visto negli ultimi 75 secondi
export const SERIES_GAMES = 3;
export const WINS_NEEDED = 2;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // niente 0/O e 1/I, facili da confondere
export const normalizeCode = (code: unknown) => (typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');

const other = (s: Side): Side => (s === 'player' ? 'cpu' : 'player');
const flipOutcome = (o: Outcome): Outcome => (o === 'draw' ? 'draw' : other(o));
const sideOf = (rec: PvpRecord, uid: string): Side | null => (rec.host === uid ? 'player' : rec.guest === uid ? 'cpu' : null);
const asSide = (s: MatchState, side: Side) => (side === 'player' ? s : flipMatch(s));
const forSide = (o: Outcome, side: Side) => (side === 'player' ? o : flipOutcome(o));

// stato della serie dal punto di vista dell'host
// (bestOf: partite della serie; la gara classificata è secca)
export function seriesState(results: Outcome[], bestOf = SERIES_GAMES) {
  const host = results.filter((r) => r === 'player').length;
  const guest = results.filter((r) => r === 'cpu').length;
  const need = bestOf === SERIES_GAMES ? WINS_NEEDED : Math.floor(bestOf / 2) + 1;
  const over = host >= need || guest >= need || results.length >= bestOf;
  const outcome: Outcome = host > guest ? 'player' : guest > host ? 'cpu' : 'draw';
  return { over, outcome };
}

const finalOutcome = (rec: PvpRecord): Outcome =>
  rec.forfeit ? other(rec.forfeit) : seriesState(rec.results, rec.bestOf).outcome;

function decksOrThrow(p: Parameters<typeof seriesDecks>[0]) {
  const decks = seriesDecks(p);
  if (!decks) throw new GameError('decks_not_ready');
  return decks.map((d) => d.map((c) => c.id));
}

async function pvpResponse(store: Store, id: string, rec: PvpRecord, now: number, game?: number): Promise<GameResponse> {
  const side = sideOf(rec, store.me.id) ?? 'cpu';
  const current = Math.max(0, rec.games.length - 1);
  const finished = rec.status === 'finished';
  const opponentId = side === 'player' ? rec.guest : rec.host;
  const info: PvpInfo = {
    id,
    code: rec.code,
    status: rec.status,
    opponent: side === 'player' ? rec.guestName : rec.hostName,
    invited: !!rec.invitee,
    game: current,
    results: rec.results.map((r) => forSide(r, side)),
    seriesOutcome: finished ? forSide(finalOutcome(rec), side) : null,
    timeLeft: rec.status === 'playing' && rec.deadline ? Math.max(0, rec.deadline - now) : null,
    sinceMove: rec.movedAt ? Math.max(0, now - rec.movedAt) : null,
    opponentLeft: !!rec.forfeit && rec.forfeit !== side,
    opponentIsFriend: finished && opponentId ? await store.isFriend(opponentId) : false,
    bestOf: rec.bestOf ?? SERIES_GAMES,
    ...(rec.ranked ? { opponentPoints: side === 'player' ? rec.ranked.guest : rec.ranked.host } : {}),
    ...(rec.bot ? { bot: true } : {}),
    ...(opponentId && store.devAccounts().includes(opponentId) ? { opponentDev: true } : {}),
    ...(opponentId && store.playerTags()[opponentId] ? { opponentTag: store.playerTags()[opponentId] } : {}),
  };
  const res: GameResponse = { pvp: info };
  const g = typeof game === 'number' && game >= 0 && game < rec.games.length ? game : current;
  if (rec.games[g]) {
    const view = toView(asSide(loadMatch(rec.games[g]), side));
    // abbandono: la partita in corso finisce lì
    if (rec.forfeit && g === current && !view.outcome) view.outcome = forSide(finalOutcome(rec), side);
    res.view = view;
  }
  if (finished) {
    res.rewards = side === 'player' ? rec.rewards.host : rec.rewards.guest;
    res.progress = await myProgress(store);
  }
  return res;
}

// Applica una mossa (o un abbandono). Se la partita finisce si passa alla successiva della serie;
// se finisce la serie si assegnano i premi a entrambi.
// Tempo scaduto per chi doveva scegliere: la scelta passa all'avversario, con un tempo nuovo.
async function passChoice(store: Store, ctx: Ctx, id: string, rec: PvpRecord, rev: number, state: MatchState) {
  const games = [...rec.games];
  games[games.length - 1] = storeMatch(passTurn(state));
  const saved: PvpRecord = { ...rec, games, deadline: nowOf(ctx) + PVP_TURN_MS };
  if (!(await store.updatePvp(id, saved, rev))) throw new GameError('busy', 409);
  return saved;
}

// Modalità Strategica: salva la mossa segreta; se ha scelto anche l'altro, il round si gioca.
async function commitHand(store: Store, ctx: Ctx, id: string, rec: PvpRecord, rev: number, state: MatchState) {
  const resolved = resolveCommitted(state);
  if (resolved) return advance(store, ctx, id, rec, rev, resolved);
  const games = [...rec.games];
  games[games.length - 1] = storeMatch(state);
  const saved: PvpRecord = { ...rec, games };
  if (!(await store.updatePvp(id, saved, rev))) throw new GameError('busy', 409);
  return saved;
}

async function advance(store: Store, ctx: Ctx, id: string, rec: PvpRecord, rev: number, next: MatchState | null, forfeit?: Side) {
  const now = nowOf(ctx);
  const games = [...rec.games];
  const results = [...rec.results];
  let gameOver: Outcome | null = null;
  if (next) {
    next = rec.bot ? botTurn(next, ctx) : next;
    games[games.length - 1] = storeMatch(next);
    gameOver = matchOutcome(next);
    if (gameOver) results.push(gameOver);
  }
  const finished = !!forfeit || seriesState(results, rec.bestOf).over;
  // il tempo del turno successivo parte quando i due telefoni passano alla carta nuova
  let deadline: number | null = finished ? null : now + PVP_REVEAL_MS + PVP_TURN_MS;
  if (gameOver && !finished) {
    // partita successiva: inizia a scegliere chi ha perso l'ultima (in caso di pareggio, chi non aveva iniziato)
    const g = games.length;
    const firstBefore = rec.games[g - 1]?.history[0]?.chooser ?? 'player';
    const chooser: Side = gameOver === 'draw' ? other(firstBefore) : other(gameOver);
    const m = newMatch(rec.hostDecks[g].map(cardOrThrow), rec.guestDecks![g].map(cardOrThrow), ctx.rng, chooser, HAND_SIZE);
    games.push(storeMatch(m));
    deadline = now + PVP_REVEAL_MS + PVP_TURN_MS + NEXT_GAME_MS;
  }
  const saved: PvpRecord = {
    ...rec,
    games,
    results,
    forfeit: forfeit ?? rec.forfeit,
    status: finished ? 'finished' : 'playing',
    deadline,
    movedAt: next ? now : rec.movedAt,
  };
  if (!(await store.updatePvp(id, saved, rev))) throw new GameError('busy', 409);
  if (!finished) return saved;

  const outcome = finalOutcome(saved);
  const last = loadMatch(games[games.length - 1]);
  const rewards: PvpRecord['rewards'] = {};
  // gara classificata "regalata": l'avversario esce subito, o i due si sono già sfidati troppe volte oggi
  const quick = !!saved.ranked && !!saved.forfeit && games.length === 1 && last.history.length < RANKED_MIN_ROUNDS;
  const same =
    !!saved.ranked && !saved.bot && (await store.rankedPairCount(saved.host, saved.guest!, now - 24 * 3_600_000)) > RANKED_SAME_OPPONENT;
  // chi ha invitato ciascuno dei due (per l'evento inviti): invitedBy.player = chi ha invitato l'ospite, e viceversa
  const invitedBy: Record<Side, string | null> =
    !saved.ranked && !saved.forfeit && saved.guest
      ? { player: await store.invitedByOf(saved.guest), cpu: await store.invitedByOf(saved.host) }
      : { player: null, cpu: null };
  for (const side of ['player', 'cpu'] as const) {
    if (side === 'cpu' && saved.bot) continue; // il bot non ha un profilo
    const uid = side === 'player' ? saved.host : saved.guest!;
    const date = (side === 'player' ? saved.hostDate : saved.guestDate) ?? ctx.today;
    await withProfile(
      store,
      ctx,
      (p) => {
        const mine = forSide(outcome, side);
        // vittoria per abbandono lampo: nessun premio della partita a chi resta
        const gift = mine === 'player' && quick;
        const end = gift ? { progress: p, rewards: { packEarned: false, dailyWon: false, missionsCompleted: 0, credits: 0 } as MatchRewards } : applyMatchEnd(p, asSide(last, side), date, { friend: true, bot: !!saved.bot, outcome: mine });
        let progress = end.progress;
        let got = end.rewards;
        // gara classificata: punti campionato (ed eventuale promozione con il suo premio)
        if (saved.ranked) {
          if (same) {
            const r = rankedOf(progress);
            got = { ...got, ranked: { delta: 0, points: r.points, league: leagueOf(r.points), noPoints: 'same' } };
          } else {
            const r = applyRanked(progress, mine, !!saved.forfeit, !!saved.bot);
            progress = r.progress;
            got = { ...got, ranked: r.result };
          }
        }
        // evento inviti: sfida tra amici finita (senza abbandono) con un amico che si è iscritto con il tuo codice
        const friendId = side === 'player' ? saved.guest : saved.host;
        if (!saved.ranked && !saved.forfeit && friendId && invitedBy[side] === uid) {
          const bonus = inviteReward(progress, friendId, true, now);
          if (bonus) {
            progress = bonus.progress;
            got = { ...got, invite: bonus.reward };
          }
        }
        rewards[side === 'player' ? 'host' : 'guest'] = got;
        return { progress: { ...progress, matchBonus: matchBonusFor(got.credits, !!saved.ranked) } };
      },
      uid,
    );
  }
  const done = { ...saved, rewards };
  await store.updatePvp(id, done, rev + 1);
  return done;
}

async function loadPvp(store: Store, id: unknown) {
  const got = typeof id === 'string' ? await store.getPvp(id) : null;
  if (!got || !sideOf(got.rec, store.me.id)) throw new GameError('no_match', 404);
  return got;
}

// l'avversario entra (con il codice o accettando l'invito): si parte con la prima partita
async function startSeries(store: Store, ctx: Ctx, id: string, rec: PvpRecord, rev: number, date: string) {
  const now = nowOf(ctx);
  const guestDecks = decksOrThrow(await myProgress(store));
  // modalità Strategica (mano di 3 carte e jolly), come nella gara classificata ma senza coppe;
  // la prima partita la guida chi ha la carta più debole, le altre chi ha perso la precedente
  const hostDeck = rec.hostDecks[0].map(cardOrThrow);
  const guestDeck = guestDecks[0].map(cardOrThrow);
  const first = newMatch(hostDeck, guestDeck, ctx.rng, firstLeader(hostDeck, guestDeck, 0, 0, ctx.rng), HAND_SIZE);
  const next: PvpRecord = {
    ...rec,
    status: 'playing',
    guest: store.me.id,
    guestName: store.me.name,
    guestDecks,
    guestDate: date,
    games: [storeMatch(first)],
    results: [],
    deadline: now + PVP_TURN_MS,
  };
  if (!(await store.updatePvp(id, next, rev))) throw new GameError('bad_code', 404); // entrato prima un altro
  return pvpResponse(store, id, next, now);
}

// ---- gara classificata ----

const newCode = (ctx: Ctx) => Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(ctx.rng() * CODE_CHARS.length)]).join('');

// ---- bot della gara classificata ----
// Se nessun giocatore del campionato arriva entro BOT_AFTER_MS, si corre contro il bot: stesse regole
// (modalità Strategica, mazzo con la stessa composizione di rarità del giocatore), ma coppe vinte dimezzate.
const BOT_NAMES = ['Pistone', 'Turbo', 'Cordolo', 'Scia', 'Pitlane', 'Diffusore', 'Alettone', 'Chicane'];

// Il bot sceglie subito la sua mossa del round, senza guardare quella del giocatore (come la CPU dell'allenamento).
function botTurn(s: MatchState, ctx: Ctx): MatchState {
  if (!s.hand || matchOutcome(s) || s.pending?.cpu) return s;
  const pick = cpuPickCard(s, ctx.rng);
  const played = pick.state.cpu[s.round].id;
  const card = Math.max(0, handOf(s, 'cpu').findIndex((c) => c.id === played));
  return commitMove(s, 'cpu', { card, ...(s.chooser === 'cpu' ? { stat: pick.stat } : {}) });
}

async function startBot(store: Store, ctx: Ctx, me: Omit<QueueRow, 'user'> & { joinedAt: number }): Promise<GameResponse> {
  const now = nowOf(ctx);
  // esco dalla coda; se non c'ero più mi ha appena preso un giocatore vero: si gioca quella partita
  if (!(await store.queueLeave())) {
    const active = await activeRankedResponse(store, now);
    if (active) return active;
    throw new GameError('not_queued', 409);
  }
  const myDeck = me.deck.map(cardOrThrow);
  const botDeck = buildCpuDeck(myDeck, ctx.rng, PLAYABLE_CARDS, 3);
  const league = leagueRange(me.points);
  const botPoints = Math.min(league.hi, Math.max(league.lo, me.points + Math.round((ctx.rng() - 0.5) * 120)));
  // contro il bot guida sempre il giocatore il primo round
  const first = botTurn(newMatch(myDeck, botDeck, ctx.rng, 'player', HAND_SIZE), ctx);
  const rec: PvpRecord = {
    code: newCode(ctx),
    status: 'playing',
    host: store.me.id,
    hostName: store.me.name,
    hostDecks: [me.deck],
    hostDate: me.date,
    invitee: null,
    guest: null,
    guestName: `🤖 Bot ${BOT_NAMES[Math.floor(ctx.rng() * BOT_NAMES.length)]}`,
    guestDecks: [botDeck.map((c) => c.id)],
    guestDate: me.date,
    games: [storeMatch(first)],
    results: [],
    deadline: now + PVP_TURN_MS,
    forfeit: null,
    rewards: {},
    createdAt: now,
    bestOf: 1,
    ranked: { host: me.points, guest: botPoints },
    bot: true,
  };
  const id = await store.createPvp(rec);
  if (!id) throw new GameError('busy', 409);
  return pvpResponse(store, id, rec, now);
}

// Cerca un avversario per chi è in coda (me): se c'è, toglie entrambi dalla coda e crea la partita.
// L'host è l'avversario (era in coda per primo), l'ospite sono io.
async function tryPair(store: Store, ctx: Ctx, me: Omit<QueueRow, 'user'> & { joinedAt: number }): Promise<GameResponse> {
  const now = nowOf(ctx);
  const fresh = now - QUEUE_FRESH_MS;
  const w = QUEUE_WINDOW(now - me.joinedAt);
  // avversario con punti vicini e sempre dello stesso campionato
  const league = leagueRange(me.points);
  const opp = await store.queueClaim(me.points, Math.max(league.lo, me.points - w), Math.min(league.hi, me.points + w), fresh);
  if (!opp) {
    // prima sempre un giocatore vero; il bot solo dopo BOT_AFTER_MS di attesa
    const waited = now - me.joinedAt;
    if (waited >= BOT_AFTER_MS) return startBot(store, ctx, me);
    const searching = Math.max(0, (await store.queueCount(fresh)) - 1);
    return { queue: { waited, searching, botIn: BOT_AFTER_MS - waited } };
  }
  // gara classificata: modalità Strategica (mano di 3 carte, jolly di gara per entrambi)
  // guida il primo round chi ha la carta più debole (vedi firstLeader)
  const hostDeck = opp.deck.map(cardOrThrow);
  const guestDeck = me.deck.map(cardOrThrow);
  const leader = firstLeader(hostDeck, guestDeck, opp.points, me.points, ctx.rng);
  const first = newMatch(hostDeck, guestDeck, ctx.rng, leader, HAND_SIZE);
  const rec: PvpRecord = {
    code: newCode(ctx),
    status: 'playing',
    host: opp.user,
    hostName: opp.name,
    hostDecks: [opp.deck],
    hostDate: opp.date,
    invitee: null,
    guest: store.me.id,
    guestName: store.me.name,
    guestDecks: [me.deck],
    guestDate: me.date,
    games: [storeMatch(first)],
    results: [],
    deadline: now + PVP_TURN_MS,
    forfeit: null,
    rewards: {},
    createdAt: now,
    bestOf: 1,
    ranked: { host: opp.points, guest: me.points },
  };
  const id = await store.createPvp(rec);
  if (!id) throw new GameError('busy', 409);
  return pvpResponse(store, id, rec, now);
}

async function activeRankedResponse(store: Store, now: number) {
  const active = await store.activeRanked();
  return active ? pvpResponse(store, active.id, active.rec, now) : null;
}

// null = azione non della sfida tra amici
export async function handlePvp(req: GameRequest, store: Store, ctx: Ctx): Promise<GameResponse | null> {
  const now = nowOf(ctx);
  switch (req.action) {
    case 'pvp_create': {
      checkDate(req.date, ctx.today);
      const hostDecks = decksOrThrow(await myProgress(store));
      const invitee = typeof req.invite === 'string' ? req.invite : null;
      if (invitee && !(await store.isFriend(invitee))) throw new GameError('not_friend');
      for (let i = 0; i < 6; i++) {
        const code = Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(ctx.rng() * CODE_CHARS.length)]).join('');
        const rec: PvpRecord = {
          code,
          status: 'waiting',
          host: store.me.id,
          hostName: store.me.name,
          hostDecks,
          hostDate: req.date,
          invitee,
          guest: null,
          guestName: null,
          guestDecks: null,
          guestDate: null,
          games: [],
          results: [],
          deadline: null,
          forfeit: null,
          rewards: {},
          createdAt: now,
        };
        const id = await store.createPvp(rec);
        if (id) return pvpResponse(store, id, rec, now);
      }
      throw new GameError('busy', 409);
    }

    case 'pvp_join': {
      checkDate(req.date, ctx.today);
      const found = await store.findPvpByCode(normalizeCode(req.code));
      if (!found || now - found.rec.createdAt > PVP_CODE_TTL_MS) throw new GameError('bad_code', 404);
      if (found.rec.host === store.me.id) throw new GameError('own_match');
      return startSeries(store, ctx, found.id, found.rec, found.rev, req.date);
    }

    case 'pvp_accept': {
      checkDate(req.date, ctx.today);
      const got = typeof req.match === 'string' ? await store.getPvp(req.match) : null;
      if (!got || got.rec.invitee !== store.me.id || got.rec.status !== 'waiting' || now - got.rec.createdAt > PVP_CODE_TTL_MS)
        throw new GameError('bad_code', 404);
      return startSeries(store, ctx, req.match, got.rec, got.rev, req.date);
    }

    case 'pvp_decline': {
      const got = typeof req.match === 'string' ? await store.getPvp(req.match) : null;
      if (got && got.rec.invitee === store.me.id && got.rec.status === 'waiting')
        await store.updatePvp(req.match, { ...got.rec, status: 'cancelled' }, got.rev);
      return {};
    }

    case 'pvp_state': {
      let { rec, rev } = await loadPvp(store, req.match);
      // tempo scaduto: la scelta passa all'avversario; se scade anche il suo, il server sceglie la metrica
      // migliore per lui
      if (rec.status === 'playing' && rec.deadline !== null && now > rec.deadline) {
        const state = loadMatch(rec.games[rec.games.length - 1]);
        const { player, cpu } = currentCards(state);
        try {
          if (state.hand && !matchOutcome(state)) {
            // Strategica: chi non ha scelto gioca la prima carta (e, se guida, la metrica migliore)
            let s = state;
            for (const side of ['player', 'cpu'] as const) if (!s.pending?.[side]) s = commitMove(s, side, autoMove(s, side));
            rec = await commitHand(store, ctx, req.match, rec, rev, s);
          } else if (!state.passed && !matchOutcome(state)) rec = await passChoice(store, ctx, req.match, rec, rev, state);
          else {
            const next = playRound(state, bestStat(state.chooser === 'player' ? player : cpu, availableStats(state)));
            rec = await advance(store, ctx, req.match, rec, rev, next);
          }
        } catch (e) {
          if (!(e instanceof GameError && e.code === 'busy')) throw e;
          rec = (await loadPvp(store, req.match)).rec; // l'ha già fatto un'altra richiesta
        }
      }
      return pvpResponse(store, req.match, rec, now, req.game);
    }

    case 'pvp_play': {
      const { rec, rev } = await loadPvp(store, req.match);
      if (rec.status !== 'playing') throw new GameError('match_finished');
      if (req.game !== rec.games.length - 1) throw new GameError('not_your_turn', 409);
      const side = sideOf(rec, store.me.id)!;
      const state = loadMatch(rec.games[req.game]);
      if (state.hand) {
        // Strategica: tutti e due scelgono in segreto la carta (chi guida anche la metrica), poi si scopre
        if (state.pending?.[side]) throw new GameError('not_your_turn', 409);
        if (req.jolly !== undefined && (!isJollyKind(req.jolly) || jollyUsedBy(state, side))) throw new GameError('bad_jolly');
        if (req.jolly && boostsOf(await myProgress(store), req.jolly) <= 0) throw new GameError('no_jolly');
        const free = req.stat && STATS.some((s) => s.key === req.stat) ? req.stat : undefined;
        let committed: MatchState;
        try {
          committed = commitMove(state, side, { card: Number(req.card ?? 0), stat: free, jolly: req.jolly });
        } catch {
          throw new GameError(state.chooser === side && !free ? 'bad_stat' : 'bad_card');
        }
        const next = await commitHand(store, ctx, req.match, rec, rev, committed);
        const res = await pvpResponse(store, req.match, next, now, req.game);
        if (req.jolly) {
          const kind = req.jolly;
          const spent = await withProfile(store, ctx, (p) => ({ progress: spendBoost(p, kind) ?? p }));
          if (!res.progress) res.progress = spent.progress;
        }
        return res;
      }
      if (state.chooser !== side) throw new GameError('not_your_turn', 409);
      if (!req.stat || !STATS.some((s) => s.key === req.stat) || !isAvailable(state, req.stat)) throw new GameError('bad_stat');
      const next = await advance(store, ctx, req.match, rec, rev, playRound(state, req.stat));
      return pvpResponse(store, req.match, next, now, req.game);
    }

    case 'pvp_pass': {
      // il telefono di chi doveva scegliere segnala che il suo tempo è finito
      const { rec, rev } = await loadPvp(store, req.match);
      if (rec.status !== 'playing') throw new GameError('match_finished');
      if (req.game !== rec.games.length - 1) throw new GameError('not_your_turn', 409);
      const state = loadMatch(rec.games[req.game]);
      // Strategica: il tempo lo gestisce il server (allo scadere gioca la prima carta)
      if (state.hand || state.chooser !== sideOf(rec, store.me.id) || state.passed) throw new GameError('not_your_turn', 409);
      const next = await passChoice(store, ctx, req.match, rec, rev, state);
      return pvpResponse(store, req.match, next, now, req.game);
    }

    case 'pvp_quit': {
      const { rec, rev } = await loadPvp(store, req.match);
      const side = sideOf(rec, store.me.id)!;
      if (rec.status === 'waiting') {
        await store.updatePvp(req.match, { ...rec, status: 'cancelled' }, rev);
        return {};
      }
      if (rec.status !== 'playing') return pvpResponse(store, req.match, rec, now);
      // chi abbandona perde la serie
      const next = await advance(store, ctx, req.match, rec, rev, null, side);
      return pvpResponse(store, req.match, next, now);
    }

    case 'ranked_join': {
      checkDate(req.date, ctx.today);
      // già in una gara (app riaperta, doppio tocco): si rientra in quella
      const active = await activeRankedResponse(store, now);
      if (active) return active;
      // si gioca con il mazzo della Ranked scelto (4 o 5); finché non c'è, con il mazzo in uso
      const p = await myProgress(store);
      // in Ranked valgono i limiti di rarità del campionato
      const deck = validDeck(rankedDeckIds(p), p, undefined, deckCapsOf(p)).map((c) => c.id);
      const row = { name: store.me.name, points: rankedOf(p).points, deck, date: req.date };
      const { joinedAt } = await store.queueJoin(row, now);
      return tryPair(store, ctx, { ...row, joinedAt });
    }

    case 'ranked_poll': {
      const active = await activeRankedResponse(store, now);
      if (active) return active;
      const me = await store.queueTouch(now);
      if (!me) {
        // appena preso da un avversario (la partita sta per nascere) oppure fuori dalla coda: il telefono riprova
        const again = await activeRankedResponse(store, now);
        if (again) return again;
        throw new GameError('not_queued', 409);
      }
      return tryPair(store, ctx, me);
    }

    case 'ranked_cancel': {
      await store.queueLeave();
      // preso da un avversario proprio adesso: la partita c'è già, si gioca
      return (await activeRankedResponse(store, now)) ?? {};
    }

    case 'ping': {
      await store.touch(now);
      const invites = (await store.invitesForMe())
        .filter((i) => now - i.rec.createdAt <= PVP_CODE_TTL_MS)
        .map((i) => ({ id: i.id, from: i.rec.hostName }));
      return { invites, online: await store.countOnline(now - ONLINE_MS) };
    }

    case 'friends': {
      await store.touch(now);
      const list = await store.listFriends();
      const ranks = list.length ? await store.rankedRanks(list.map((f) => f.id), ctx.today) : {};
      const friends = list
        .map((f) => ({
          id: f.id,
          name: f.name,
          avatar: f.avatar ?? null,
          online: f.lastSeen !== null && now - f.lastSeen < ONLINE_MS,
          ...(ranks[f.id] ? { rank: ranks[f.id] } : {}),
          ...(store.devAccounts().includes(f.id) ? { dev: true } : {}),
          ...(store.playerTags()[f.id] ? { tag: store.playerTags()[f.id] } : {}),
        }))
        .sort((a, b) => Number(b.online) - Number(a.online) || (a.name ?? '').localeCompare(b.name ?? ''));
      return { friends };
    }

    case 'ranked_top': {
      await store.touch(now);
      const devs = store.devAccounts();
      const top = (await store.rankedTop(ctx.today)).map((p) => ({
        id: p.id,
        rank: p.rank,
        name: p.name,
        avatar: p.avatar ?? null,
        points: p.points,
        online: p.id === store.me.id || (p.lastSeen !== null && now - p.lastSeen < ONLINE_MS),
        ...(devs.includes(p.id) ? { dev: true } : {}),
        ...(store.playerTags()[p.id] ? { tag: store.playerTags()[p.id] } : {}),
        ...(p.id === store.me.id ? { me: true } : {}),
      }));
      return { top };
    }

    case 'news_seen': {
      if (typeof req.id !== 'string') throw new GameError('bad_request');
      const res = await withProfile(store, ctx, (p) => ({ progress: markNewsSeen(p, req.id, now) }));
      return { progress: res.progress };
    }

    case 'shout_seen': {
      // messaggio personale dello sviluppatore (in Ranked) letto: non ricompare
      const tag = store.playerTags()[store.me.id];
      if (!tag) throw new GameError('bad_request');
      const res = await withProfile(store, ctx, (p) => ({ progress: { ...p, news: { ...newsOf(p), shout: tag } } }));
      return { progress: res.progress };
    }

    case 'player_stats': {
      if (typeof req.player !== 'string' || !/^[0-9a-z-]{1,64}$/i.test(req.player)) throw new GameError('no_player', 404);
      const uid = req.player;
      const [acc, row] = [await store.getAccount(uid), await store.getProfile(uid)];
      if (!acc?.nickname || acc.movedTo || !row) throw new GameError('no_player', 404);
      const p = normalizeProgress(row.progress);
      const ranked = rankedOf(p);
      const ranks = await store.rankedRanks([uid], ctx.today);
      const best3 = Object.keys(p.owned)
        .map((id) => CARD_BY_ID.get(id))
        .filter((c) => !!c)
        .sort((a, b) => b.ovr - a.ovr || a.id.localeCompare(b.id))
        .slice(0, 3)
        .map((c) => c.id);
      const me = uid === store.me.id;
      return {
        player: {
          id: uid,
          name: acc.nickname,
          avatar: acc.avatar ?? null,
          favorite: acc.favorite ?? null,
          points: ranked.points,
          best: ranked.best,
          rank: ranks[uid] ?? null,
          wins: p.wins,
          losses: p.losses,
          draws: p.draws,
          pvpWins: p.stats?.pvpWins ?? 0,
          packs: p.stats?.packs ?? 0,
          cards: collectionSize(p),
          total: TOTAL_CARDS,
          best3,
          ...(store.devAccounts().includes(uid) ? { dev: true } : {}),
          ...(store.playerTags()[uid] ? { tag: store.playerTags()[uid] } : {}),
          ...(!me && (await store.isFriend(uid)) ? { friend: true } : {}),
          ...(me ? { me: true } : {}),
        },
      };
    }

    case 'friend_add': {
      // si può aggiungere solo qualcuno con cui si è giocata una sfida
      const { rec } = await loadPvp(store, req.match);
      const opponent = rec.host === store.me.id ? rec.guest : rec.host;
      if (!opponent) throw new GameError('no_match', 404);
      await store.addFriend(opponent);
      return {};
    }

    case 'friend_remove': {
      // solo id validi (finiscono in un filtro del database)
      if (typeof req.friend === 'string' && /^[0-9a-z-]{1,64}$/i.test(req.friend)) await store.removeFriend(req.friend);
      return {};
    }

    default:
      return null;
  }
}
