import type { MatchMode } from '../game/deckRules';
import type { StatKey } from '../types';
import type { Progress } from '../game/collection';
import type { CpuLevel, JollyKind, MatchOutcome, Side } from '../game/engine';
import type { MatchRewards, MatchView, StoredMatch } from '../game/match';
import type { PackKind } from '../game/shop';
import type { Avatar, PlayerProfile } from '../game/profile';

// Tipi condivisi tra la logica del server, il database (Store) e il telefono.

export type GameRequest =
  | { action: 'sync'; guest?: Partial<Progress> }
  // account senza Google: profilo con nickname, avatar e pilota preferito
  // (recover: app vecchie, accesso con il solo codice)
  | { action: 'profile_create'; nickname?: string; avatar?: Avatar; favorite?: string | null; guest?: Partial<Progress>; recover?: string; referral?: string }
  | { action: 'profile_update'; nickname?: string; avatar?: Avatar; favorite?: string | null }
  // accesso da un altro dispositivo: username (il nickname) e codice di recupero (la password)
  | { action: 'login'; username: string; code: string }
  | { action: 'logout' }
  // Play Giochi (app Android): codice monouso dell'account Play Giochi, verificato dal server con Google
  | { action: 'play_games'; code: string }
  | { action: 'recovery_new' }
  | { action: 'account_delete'; confirm: true }
  | { action: 'admin_reset_code'; username: string } // solo amministratori: nuovo codice per chi l'ha dimenticato
  | { action: 'admin_players' } // solo amministratori: chi è online e chi ha giocato nelle ultime 24 ore
  // codice dimenticato: richiesta di aiuto all'amministratore (con le risposte per verificare che sia il proprietario)
  | { action: 'support_request'; username: string; email: string; answers: SupportAnswers }
  | { action: 'support_list' } // amministratori: richieste in attesa, con i dati veri dell'account per confrontarle
  | { action: 'support_resolve'; id: string; approve: boolean } // amministratori: approva (nuovo codice) o rifiuta
  | { action: 'set_deck'; deck: string[] }
  | { action: 'set_decks'; decks: string[][]; active: number; ranked?: string[][]; rankedActive?: number }
  | { action: 'open_pack'; date?: string }
  | { action: 'buy_pack'; kind?: PackKind; date?: string }
  | { action: 'store'; date: string }
  | { action: 'buy_store'; card: string; date: string }
  | { action: 'use_jolly'; card: string }
  | { action: 'buy_boost'; kind: JollyKind } // jolly di gara (DRS, Safety Car) al mercato
  | { action: 'claim_mission'; index: number; date: string }
  | { action: 'login_reward'; date: string } // premio giornaliero del negozio
  | { action: 'ad_reward'; nonce: string; date: string } // video con premio (verificato da Google, vedi admob-ssv)
  | { action: 'ad_match_bonus'; nonce: string; date: string } // video a fine gara: monete dell'ultima gara ×2 / ×3
  | { action: 'match_start'; deck: string[]; daily: boolean; date: string; slot?: number; mode?: MatchMode; loan?: boolean; hand?: boolean; level?: CpuLevel }
  | { action: 'match_play'; match: string; stat?: StatKey; card?: number; jolly?: JollyKind } // card/jolly: modalità Strategica
  | { action: 'match_pass'; match: string } // tempo scaduto: sceglie la CPU
  | { action: 'match_quit'; match: string }
  // sfida tra amici (al meglio di 3, con i 3 mazzi salvati)
  | { action: 'pvp_create'; date: string; invite?: string }
  | { action: 'pvp_join'; code: string; date: string }
  | { action: 'pvp_accept'; match: string; date: string }
  | { action: 'pvp_decline'; match: string }
  | { action: 'pvp_state'; match: string; game?: number }
  // nella modalità Strategica (gara classificata) anche la carta della mano e il jolly; la metrica solo se guidi tu
  | { action: 'pvp_play'; match: string; game: number; stat?: StatKey; card?: number; jolly?: JollyKind }
  | { action: 'pvp_pass'; match: string; game: number } // tempo scaduto: sceglie l'amico
  | { action: 'pvp_quit'; match: string }
  // gara classificata: coda per trovare un avversario con punti simili (partita secca, mazzo in uso)
  | { action: 'ranked_join'; date: string }
  | { action: 'ranked_poll' }
  | { action: 'ranked_cancel' }
  // invita un amico: il tuo codice invito (si crea la prima volta)
  | { action: 'invite_code' }
  // amici e presenza online
  | { action: 'ping' }
  | { action: 'friends' }
  | { action: 'friend_add'; match: string }
  | { action: 'friend_remove'; friend: string }
  // scambi tra amici: cosa si può scambiare con un amico, proporre, elenco, accettare, rifiutare o ritirare
  | { action: 'trade_options'; friend: string; date: string }
  | { action: 'trade_propose'; friend: string; give: string; want: string; date: string }
  | { action: 'trade_list' }
  | { action: 'trade_accept'; trade: string; date: string }
  | { action: 'trade_decline'; trade: string }
  | { action: 'trade_cancel'; trade: string }
  // bacheca scambi (con tutti)
  | { action: 'market_list'; date: string }
  | { action: 'market_offer'; give: string; wants: string[]; date: string }
  | { action: 'market_cancel'; offer: string; date: string }
  | { action: 'market_fill'; offer: string; want: string; date: string }
  | { action: 'friend_add_offer'; offer: string }
  | { action: 'ranked_top' } // top 100 Ranked in tempo reale
  | { action: 'player_stats'; player: string }
  | { action: 'news_seen'; id: string } // popup Novità visto (fa partire l'evento inviti)
  | { action: 'shout_seen' }; // messaggio personale dello sviluppatore letto

export type PvpStatus = 'waiting' | 'playing' | 'finished' | 'cancelled';
export type Outcome = Exclude<MatchOutcome, null>;

// Sfida tra amici salvata sul server, "vista dall'host": player = host, cpu = ospite.
export interface PvpRecord {
  code: string;
  status: PvpStatus;
  host: string;
  hostName: string | null;
  hostDecks: string[][];
  hostDate: string;
  invitee: string | null; // amico invitato direttamente (oltre al codice)
  guest: string | null;
  guestName: string | null;
  guestDecks: string[][] | null;
  guestDate: string | null;
  games: StoredMatch[]; // le partite della serie; l'ultima è quella in corso
  results: Outcome[]; // esito delle partite finite, dal punto di vista dell'host
  deadline: number | null; // entro quando deve scegliere chi è di turno (ms)
  movedAt?: number; // quando è stata fatta l'ultima mossa (ms)
  forfeit: Side | null; // chi ha abbandonato
  rewards: { host?: MatchRewards; guest?: MatchRewards };
  createdAt: number;
  bestOf?: number; // partite della serie (assente = 3); la gara classificata è secca (1)
  ranked?: { host: number; guest: number }; // gara classificata: punti campionato dei due all'inizio
  bot?: boolean; // gara classificata contro il bot: l'host è il giocatore, l'ospite (guest null) è il bot
}

// cosa sa il telefono della sfida
export interface PvpInfo {
  id: string;
  code: string;
  status: PvpStatus;
  opponent: string | null;
  invited: boolean; // sfida a un amico (in attesa che accetti)
  game: number; // partita in corso (0, 1, 2)
  results: Outcome[]; // esiti delle partite finite, dal tuo punto di vista
  seriesOutcome: Outcome | null; // esito della serie, quando è finita
  timeLeft: number | null; // ms prima della scelta automatica
  sinceMove: number | null; // ms dall'ultima mossa: i due telefoni passano alla carta successiva insieme
  opponentLeft: boolean;
  opponentIsFriend: boolean;
  bestOf: number; // 3 nella sfida tra amici, 1 nella gara classificata
  opponentPoints?: number; // gara classificata: punti campionato dell'avversario
  bot?: boolean; // l'avversario è il bot
  opponentDev?: boolean; // l'avversario è lo sviluppatore del gioco
  opponentTag?: PlayerTagId;
}

// in coda per la gara classificata
export interface QueueInfo {
  waited: number; // ms
  searching: number; // altri giocatori in coda in questo momento
  botIn?: number; // ms prima di correre contro il bot, se nessun giocatore arriva
}

// scambio proposto: from cede `give` e riceve `want` da to
export interface TradeRecord {
  id: string;
  from: string;
  to: string;
  give: string;
  want: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  createdAt: number;
}

// scambio visto da uno dei due: give è sempre la carta che cedi tu, want quella che ricevi
export interface TradeView {
  id: string;
  incoming: boolean; // proposto dall'amico a te
  friend: string;
  friendName: string | null;
  give: string;
  want: string;
  expiresAt: number;
}

// offerta della bacheca: owner cede `give` a chi gli dà una delle carte `wants`
export interface OfferRecord {
  id: string;
  owner: string;
  give: string;
  wants: string[];
  status: 'open' | 'done' | 'cancelled';
  createdAt: number;
  taker: string | null; // chi ha ceduto la carta (offerta conclusa)
  got: string | null; // la carta ceduta
}

// offerta vista in bacheca
export interface MarketOffer {
  id: string;
  mine: boolean; // offerta tua
  owner: string;
  ownerName: string | null;
  avatar?: Avatar | null;
  give: string;
  wants: string[];
  expiresAt: number;
  status: 'open' | 'done';
  taker?: string | null; // offerta conclusa: chi ha ceduto (o tu, se l'hai fatto tu)
  takerName?: string | null;
  got?: string | null;
  friend?: boolean; // l'altro giocatore è già tuo amico
  ownerDev?: boolean; // chi offre è lo sviluppatore del gioco
  ownerTag?: PlayerTagId;
}

export interface MarketInfo {
  offers: MarketOffer[]; // le tue (aperte e concluse di recente), poi quelle aperte degli altri
  fillsToday: number; // carte cedute oggi da te in bacheca
}

export interface TradeOptions {
  mine: string[]; // tuoi doppioni che l'amico non ha
  theirs: string[]; // doppioni dell'amico che tu non hai
  readyAt: number; // da quando si può scambiare con questo amico (ms)
  today: number; // scambi già conclusi oggi
}

export interface QueueRow {
  user: string;
  name: string | null;
  points: number;
  deck: string[];
  date: string;
}

// etichette speciali che lo sviluppatore dà a qualche giocatore (una per account)
export type PlayerTagId = 'pro' | 'unpacker' | 'tester';

export interface Friend {
  id: string;
  name: string | null;
  avatar?: Avatar | null;
  online: boolean;
  rank?: number; // posizione nella top 100 Ranked (classifica del giorno)
  dev?: boolean; // lo sviluppatore del gioco
  tag?: PlayerTagId; // etichetta speciale data dallo sviluppatore
}

// statistiche pubbliche di un giocatore (scheda dalla classifica)
export interface PlayerStats {
  id: string;
  name: string | null;
  avatar: Avatar | null;
  favorite: string | null; // id del pilota preferito
  points: number; // coppe Ranked attuali
  best: number; // campionato più alto raggiunto
  rank: number | null; // posizione nella top 100 (null = fuori)
  wins: number;
  losses: number;
  draws: number;
  pvpWins: number; // vittorie contro altri giocatori
  packs: number; // pacchetti aperti
  cards: number; // carte diverse possedute
  total: number; // carte del gioco
  best3: string[]; // le sue 3 carte migliori
  dev?: boolean;
  tag?: PlayerTagId;
  friend?: boolean;
  me?: boolean;
}

// un giocatore della top 100 Ranked di oggi (coppe della classifica, fissate per la giornata)
export interface TopPlayer {
  id: string;
  rank: number;
  name: string | null;
  avatar?: Avatar | null;
  points: number;
  online: boolean;
  dev?: boolean; // lo sviluppatore del gioco
  tag?: PlayerTagId;
  me?: boolean;
}

export interface Invite {
  id: string;
  from: string | null;
}

export interface PackResult {
  added: { card: string; duplicate: boolean; credits: number }[];
  unlockedCareers: string[];
  jolly: boolean;
}

// risposte del giocatore che ha dimenticato il codice: le confronta l'amministratore con i dati dell'account
export interface SupportAnswers {
  favorite: string | null; // id del pilota preferito
  card: string; // una carta rara che possiede
  wins: number | null; // vittorie, più o meno
  avatar: string; // com'è il suo avatar
  note: string;
}

export interface SupportRequestRow {
  id: string;
  createdAt: number;
  username: string;
  email: string;
  answers: SupportAnswers;
}

// richiesta vista dall'amministratore: le risposte e, accanto, i dati veri dell'account (null se non esiste)
export interface SupportRequestView extends SupportRequestRow {
  account: {
    nickname: string | null;
    favorite: string | null;
    avatar: Avatar | null;
    wins: number;
    rareCards: { id: string; name: string; match: boolean }[]; // carte Leggendarie e Platino possedute
  } | null;
}

export interface GameResponse {
  adminPlayers?: AdminPlayer[]; // pagina admin
  progress?: Progress;
  pack?: PackResult;
  unlockedCareers?: string[];
  credits?: number;
  match?: string;
  view?: MatchView;
  rewards?: MatchRewards;
  pvp?: PvpInfo;
  friends?: Friend[];
  invites?: Invite[];
  online?: number; // giocatori online adesso (con il profilo e l'app aperta)
  profile?: PlayerProfile; // il tuo profilo (nickname, avatar, pilota preferito)
  needsProfile?: boolean; // nessun profilo: va creato
  recoveryCode?: string; // codice di recupero appena creato (si mostra una volta sola)
  deleted?: boolean; // account eliminato
  account?: string; // id dell'account (per gli avvisi istantanei), anche quando il dispositivo vi ha fatto l'accesso
  // Play Giochi: signed_in = rientrato nel suo account, linked = account collegato, unlinked = nessun account
  // ancora (va creato), other = questo dispositivo usa già un altro account
  playGames?: 'signed_in' | 'linked' | 'unlinked' | 'other';
  rank?: number | null; // la mia posizione nella top 100 Ranked di oggi (null = fuori)
  admin?: boolean; // l'account è amministratore (può dare un nuovo codice a chi l'ha dimenticato)
  dev?: boolean; // l'account è dello sviluppatore del gioco (etichetta sul profilo)
  tag?: PlayerTagId; // etichetta speciale dell'account (pro player, unpacker, tester)
  top?: TopPlayer[]; // top 100 Ranked di oggi
  player?: PlayerStats; // scheda di un giocatore
  target?: string; // amministratori: nickname dell'account a cui è stato dato il nuovo codice
  username?: string; // amministratori: username dell'account (per l'email al giocatore)
  email?: string; // amministratori: email a cui mandare il nuovo codice
  supportRequests?: SupportRequestView[];
  queue?: QueueInfo; // gara classificata: ancora in cerca di un avversario
  inviteCode?: string; // il tuo codice invito
  referrals?: number; // amici che si sono iscritti con il tuo codice
  trades?: TradeView[]; // scambi in attesa (ricevuti e proposti)
  tradeOptions?: TradeOptions;
  market?: MarketInfo; // bacheca scambi
  marketReward?: number; // crediti presi cedendo una carta in bacheca
}

// dati del profilo salvati accanto alla progressione
export interface AccountRow {
  nickname: string | null;
  avatar: Avatar | null;
  favorite: string | null;
  movedTo: string | null; // profilo spostato su un altro account
}

export interface MatchRecord {
  state: StoredMatch;
  daily: boolean;
  date: string;
  finished: boolean;
}

export interface Store {
  // me: l'account di gioco; device: l'utente (anonimo) del dispositivo, collegato all'account con l'accesso
  me: { id: string; name: string | null };
  device: string;
  // profilo di chi fa la richiesta, oppure di un altro giocatore (uid) per i premi della sfida tra amici
  getProfile(uid?: string): Promise<{ progress: Partial<Progress>; version: number } | null>;
  // salva solo se nessun altro l'ha cambiato nel frattempo (version); prevVersion null = nuovo profilo
  putProfile(progress: Progress, prevVersion: number | null, uid?: string): Promise<boolean>;
  getMatch(id: string): Promise<MatchRecord | null>;
  createMatch(rec: MatchRecord): Promise<string>;
  // aggiorna solo se il round salvato è ancora `expectedRound` (evita doppi invii)
  updateMatch(id: string, rec: MatchRecord, expectedRound: number): Promise<boolean>;
  getPvp(id: string): Promise<{ rec: PvpRecord; rev: number } | null>;
  // solo sfide ancora in attesa dell'avversario
  findPvpByCode(code: string): Promise<{ id: string; rec: PvpRecord; rev: number } | null>;
  // sfide in attesa a cui sono stato invitato
  invitesForMe(): Promise<{ id: string; rec: PvpRecord }[]>;
  // null se il codice è già usato da un'altra sfida in attesa
  createPvp(rec: PvpRecord): Promise<string | null>;
  // salva solo se la sfida non è cambiata nel frattempo (rev)
  updatePvp(id: string, rec: PvpRecord, rev: number): Promise<boolean>;
  // profilo dell'account (nickname, avatar, pilota preferito)
  getAccount(uid?: string): Promise<AccountRow | null>;
  // username già usato da un altro account (il nickname, minuscolo e con _ al posto degli spazi)
  nicknameTaken(nickname: string): Promise<boolean>;
  // nuovo profilo per chi fa la richiesta; false se esiste già o il nickname è stato preso nel frattempo
  createProfile(row: { progress: Progress; nickname: string; avatar: Avatar; favorite: string | null; recoveryHash: string }): Promise<boolean>;
  updateAccount(fields: { nickname?: string; avatar?: Avatar; favorite?: string | null; recoveryHash?: string }): Promise<void>;
  // account (non spostato) con questo codice di recupero
  findByRecovery(hash: string): Promise<{ id: string; nickname: string | null } | null>;
  // amministratori: chi fa la richiesta lo è? account (non spostato) con questo username, nuovo codice di recupero
  isAdmin(): Promise<boolean>;
  // giocatori visti da `since` (per la pagina admin), con chi è in coda Ranked e chi sta giocando una sfida
  adminPlayers(since: number): Promise<AdminPlayer[]>;
  findByUsername(username: string): Promise<{ id: string; nickname: string | null } | null>;
  setRecoveryHash(account: string, hash: string): Promise<void>;
  // richieste di aiuto per il codice dimenticato: una sola in attesa per dispositivo (false se ce n'è già una)
  createSupportRequest(row: Omit<SupportRequestRow, 'id' | 'createdAt'>): Promise<boolean>;
  listSupportRequests(): Promise<SupportRequestRow[]>;
  // la richiesta gestita si cancella (con l'email): restituisce quello che c'era, o null
  takeSupportRequest(id: string): Promise<SupportRequestRow | null>;
  // collega il dispositivo all'account (accesso) o lo scollega (null: uscita)
  linkDevice(account: string | null): Promise<void>;
  // Play Giochi: id del giocatore dal codice monouso (verificato con Google), account collegato, collegamento
  playGamesPlayer(code: string): Promise<string | null>;
  findByPlayGames(player: string): Promise<string | null>;
  setPlayGames(player: string): Promise<void>;
  // elimina l'account e tutto ciò che gli appartiene (anche le copie dei profili da cui era stato recuperato
  // e i dispositivi collegati): carte, progressi, amicizie, partite
  deleteAccount(): Promise<void>;
  // presenza: "visto adesso"
  touch(now: number): Promise<void>;
  // giocatori online: quanti profili si sono fatti vivi da `since` (ms) in poi
  countOnline(since: number): Promise<number>;
  // posizioni nella top 100 Ranked di oggi (la classifica si rifà una volta al giorno) per questi account
  rankedRanks(ids: string[], today: string): Promise<Record<string, number>>;
  // la top 100 in tempo reale, in ordine, con nome, avatar e ultima volta visti (ms)
  rankedTop(today: string): Promise<{ id: string; rank: number; points: number; name: string | null; avatar: Avatar | null; lastSeen: number | null }[]>;
  // account dello sviluppatore del gioco (etichetta "Sviluppatore" visibile a tutti)
  devAccounts(): string[];
  playerTags(): Record<string, PlayerTagId>; // etichette speciali date dallo sviluppatore, per account
  // gare classificate finite tra i due giocatori da `since` (contro chi si regala punti)
  rankedPairCount(a: string, b: string, since: number): Promise<number>;
  // video con premio confermato da Google con questo codice (nell'ultima ora): lo segna come usato da me.
  // false se non c'è, è scaduto o è già stato usato.
  claimAdView(nonce: string): Promise<boolean>;
  // amici, con il nome e l'ultima volta che sono stati visti (ms)
  listFriends(): Promise<{ id: string; name: string | null; avatar?: Avatar | null; lastSeen: number | null }[]>;
  isFriend(other: string): Promise<boolean>;
  addFriend(other: string): Promise<void>; // amicizia reciproca
  removeFriend(other: string): Promise<void>;
  // gara classificata: entra (o resta) in coda, con l'ora dell'ultimo controllo; joinedAt resta quello del primo ingresso
  queueJoin(row: Omit<QueueRow, 'user'>, now: number): Promise<{ joinedAt: number }>;
  // aggiorna "visto adesso"; null se non sei più in coda (preso da un avversario o mai entrato)
  queueTouch(now: number): Promise<(Omit<QueueRow, 'user'> & { joinedAt: number }) | null>;
  queueLeave(): Promise<boolean>; // false: non ero (più) in coda, per esempio appena preso da un avversario
  // prende (e toglie dalla coda, insieme a te) un altro giocatore in coda da poco, con punti tra lo e hi; il più
  // vicino ai tuoi punti. Atomico: due richieste non possono prendere lo stesso giocatore.
  queueClaim(points: number, lo: number, hi: number, freshSince: number): Promise<QueueRow | null>;
  queueCount(freshSince: number): Promise<number>;
  // gara classificata in corso (o appena iniziata) di cui fai parte
  activeRanked(): Promise<{ id: string; rec: PvpRecord } | null>;
  // inviti: il tuo codice (null se non c'è ancora), crearlo (false se già usato da un altro), chi ha quel codice,
  // e chi ti ha invitato (si segna una volta sola: false se c'era già)
  getInviteCode(): Promise<string | null>;
  setInviteCode(code: string): Promise<boolean>;
  findByInviteCode(code: string): Promise<string | null>;
  setInvitedBy(inviter: string): Promise<boolean>;
  invitedByOf(uid: string): Promise<string | null>; // chi ha invitato questo account (null se nessuno)
  // scambi: da quando siete amici (ms, null se non lo siete), nuova proposta, proposte in attesa che ti riguardano,
  // una proposta, cambio di stato (solo se è ancora in attesa)
  friendSince(other: string): Promise<number | null>;
  createTrade(row: Omit<TradeRecord, 'id' | 'status' | 'createdAt'>): Promise<string>;
  pendingTrades(): Promise<TradeRecord[]>;
  getTrade(id: string): Promise<TradeRecord | null>;
  closeTrade(id: string, status: 'declined' | 'cancelled'): Promise<boolean>;
  // conclude lo scambio in un colpo solo: salva i due profili (se nessuno li ha cambiati nel frattempo) e segna la
  // proposta come accettata (se era ancora in attesa); false se qualcosa è cambiato e non è stato salvato nulla
  completeTrade(
    id: string,
    a: { uid: string; progress: Progress; version: number },
    b: { uid: string; progress: Progress; version: number },
  ): Promise<boolean>;
  // bacheca scambi: nuova offerta, offerte aperte di tutti create da `since`, le mie (offerte o accettate da me)
  // create da `since`, un'offerta, ritiro (solo se aperta), nomi e avatar dei giocatori
  createOffer(row: { owner: string; give: string; wants: string[] }): Promise<string>;
  openOffers(since: number, limit: number): Promise<OfferRecord[]>;
  myOffers(since: number): Promise<OfferRecord[]>;
  getOffer(id: string): Promise<OfferRecord | null>;
  closeOffer(id: string): Promise<boolean>;
  playerNames(ids: string[]): Promise<Record<string, { name: string | null; avatar: Avatar | null }>>;
  // conclude l'offerta: salva i due profili (se nessuno li ha cambiati) e la segna come conclusa da b con la
  // carta `got` (se era ancora aperta); false se qualcosa è cambiato e non è stato salvato nulla
  completeOffer(
    id: string,
    got: string,
    a: { uid: string; progress: Progress; version: number },
    b: { uid: string; progress: Progress; version: number },
  ): Promise<boolean>;
}

// Pagina admin: un giocatore visto di recente
export interface AdminPlayer {
  id: string;
  nickname: string | null;
  username: string | null;
  lastSeen: number; // ms
  points: number; // punti Ranked
  wins: number;
  losses: number;
  cards: number; // carte diverse possedute
  status: 'queue' | 'ranked' | 'friend' | null; // in coda Ranked, in gara Ranked, in sfida tra amici
}
