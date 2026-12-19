import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import { Capacitor } from "@capacitor/core";
import { App as NativeApp } from "@capacitor/app";
import { Gift, Layers, Settings, SquareStack, Swords, Trophy, UserPlus } from "lucide-react";
import { RankedScreen } from "./screens/RankedScreen";
import type { Card } from "./types";
import {
  WINS_PER_PACK,
  buyPack,
  DECK_SLOTS,
  autoFillDeck,
  autoFillDecks,
  otherDecks,
  savedDecks,
  deckSlots,
  loadProgress,
  savedDeck,
  activeSlot,
  ownedCards,
  seriesDecks,
  deckCapsOf,
  FREE_CAPS,
  withDecks,
  withRankedDecks,
  rankedDeck,
  rankedActiveSlot,
  openPack,
  bumpStats,
  resetProgress,
  saveProgress,
  spendJolly,
  starterProgress,
  buyBoost,
  spendBoost,
  boostsOf,
  type Progress,
} from "./game/collection";
import { useI18n } from "./lib/i18n";
import { useTheme } from "./lib/theme";
import { coin, useSeason } from "./lib/season";
import { SeasonFx } from "./components/SeasonFx";
import { PlayerAvatar } from "./components/PlayerAvatar";
import { ProfileEditor } from "./components/ProfileEditor";
import { useAccount } from "./hooks/useAccount";
import { syncAchievements } from "./lib/achievements";
import { haptic, setMusicMode, sfx } from "./lib/feedback";
import { HomeScreen } from "./screens/HomeScreen";
import {
  DAILY_REWARD_CREDITS,
  claimMission,
  dailyChallenge,
  dailyLoanDeck,
  missionsAfterPack,
  missionsFor,
  startDaily,
  themeMode,
  todayKey,
} from "./game/daily";
import { CPU_LEVEL, DECK_SIZE, HAND_SIZE, buildCpuDeck, isCpuLevel, newMatch, type CpuLevel, type JollyKind } from "./game/engine";
import {
  applyMatchEnd,
  localDriver,
  type MatchDriver,
  type MatchRewards,
  type MatchView,
} from "./game/match";
import { CARD_BY_ID, PLAYABLE_CARDS } from "./game/cards";
import {
  CLASSIC,
  MIN_DIFFERENT,
  deckProblems,
  decksProblems,
  fitsMode,
  parseMode,
  type MatchMode,
} from "./game/deckRules";
import { modeLabel, modeReady } from "./components/ModePicker";
import { ApiError, callGame, errorMessage } from "./lib/api";
import type {
  Friend,
  GameRequest,
  GameResponse,
  Invite,
  PvpInfo,
  PlayerTagId,
  QueueInfo,
} from "./server/actions";
import { claimLogin, loginStatus } from "./game/loginReward";
import { AD_CREDITS, MATCH_BONUS_MULT } from "./game/adReward";
import { adsAvailable, initAds, watchRewardedAd } from "./lib/ads";
import { LeagueIntro, RankedOutcome, RankedQueue, SocialTabs, leagueName } from "./components/Ranked";
import { QUEUE_POLL_MS, REFERRAL_PACKS, leagueOf } from "./game/ranked";
import { themeLabel } from "./components/Daily";
import type { OpenedPack } from "./screens/PacksScreen";

// schermate caricate solo quando servono: l'avvio dell'app è più leggero
const MatchScreen = lazy(() =>
  import("./screens/MatchScreen").then((m) => ({ default: m.MatchScreen }))
);
const DeckBuilderScreen = lazy(() =>
  import("./screens/DeckBuilderScreen").then((m) => ({
    default: m.DeckBuilderScreen,
  }))
);
const CollectionScreen = lazy(() =>
  import("./screens/CollectionScreen").then((m) => ({
    default: m.CollectionScreen,
  }))
);
const MarketScreen = lazy(() =>
  import("./screens/MarketScreen").then((m) => ({ default: m.MarketScreen }))
);
const FriendScreen = lazy(() =>
  import("./screens/FriendScreen").then((m) => ({ default: m.FriendScreen }))
);
const PacksScreen = lazy(() =>
  import("./screens/PacksScreen").then((m) => ({ default: m.PacksScreen }))
);
// segno di ogni festa (accanto al logo e nel riquadro della home)
const SEASON_MARK = { halloween: "🎃", winter: "❄️", christmas: "🎄", easter: "🐣" } as const;

const SettingsSheet = lazy(() =>
  import("./components/SettingsSheet").then((m) => ({
    default: m.SettingsSheet,
  }))
);
import { Onboarding, onboardingDone } from "./components/Onboarding";
import { AppTour, TOUR_STEPS } from "./components/AppTour";
import { ConfirmHost, askConfirm } from "./components/ConfirmDialog";
import { clearChallengeCode, takeChallengeCode, takeInviteCode } from "./lib/links";
import { listen, pvpTopic, userTopic, type Live } from "./lib/live";
import { buyAndOpen, buyFromStore, storeFor, storePrice } from "./game/shop";
import { NEWS_ID } from "./game/news";
import { NewsPopup } from "./components/NewsPopup";
import { ShoutPopup, hasShout } from "./components/ShoutPopup";

type Screen =
  | "home"
  | "builder"
  | "pick"
  | "match"
  | "collection"
  | "packs"
  | "friend"
  | "market"
  | "ranked";

const MODE_KEY = "f1-card-battle:mode";
function savedMode(): MatchMode {
  try {
    return parseMode(JSON.parse(localStorage.getItem(MODE_KEY) ?? "null")) ?? CLASSIC;
  } catch {
    return CLASSIC;
  }
}
type Tab = "home" | "collection" | "packs" | "builder" | "ranked";

// regole della partita veloce: Strategica (mano di 3 carte + jolly di gara) o Classica
export type Rules = "hand" | "classic";
const RULES_KEY = "f1-card-battle:rules";
const LEVEL_KEY = "f1-card-battle:level";
function savedLevel(): CpuLevel {
  try {
    const l = localStorage.getItem(LEVEL_KEY);
    return isCpuLevel(l) ? l : "normal";
  } catch {
    return "normal";
  }
}
function savedRules(): Rules {
  try {
    return localStorage.getItem(RULES_KEY) === "classic" ? "classic" : "hand";
  } catch {
    return "hand";
  }
}

export default function App() {
  const { t } = useI18n();
  const theme = useTheme();
  const season = useSeason(); // tema delle feste (Halloween, Inverno, Natale, Pasqua)
  const [progress, setProgressRaw] = useState<Progress>(
    () => loadProgress() ?? starterProgress()
  );
  // ogni modifica di gioco aggiorna updatedAt: serve per capire quale copia è più recente (dispositivo o cloud)
  const setProgress = useCallback(
    (next: SetStateAction<Progress>) =>
      setProgressRaw((p) => ({
        ...(typeof next === "function" ? next(p) : next),
        updatedAt: Date.now(),
      })),
    []
  );
  const [screen, setScreen] = useState<Screen>("home");
  const [driver, setDriver] = useState<MatchDriver | null>(null); // partita in corso
  const [dailyMode, setDailyMode] = useState(false); // la partita in corso è la sfida del giorno
  // modalità della partita veloce (classica, rarità, annata, nazionalità), ricordata sul dispositivo
  const [mode, setModeRaw] = useState<MatchMode>(savedMode);
  const setMode = (m: MatchMode) => {
    setModeRaw(m);
    try {
      localStorage.setItem(MODE_KEY, JSON.stringify(m));
    } catch {
      /* niente memoria: va bene lo stesso */
    }
  };
  const [rules, setRulesRaw] = useState<Rules>(savedRules);
  const setRules = (r: Rules) => {
    setRulesRaw(r);
    try {
      localStorage.setItem(RULES_KEY, r);
    } catch {
      /* niente memoria: va bene lo stesso */
    }
  };
  const [level, setLevelRaw] = useState<CpuLevel>(savedLevel); // livello della CPU
  const setLevel = (l: CpuLevel) => {
    setLevelRaw(l);
    try {
      localStorage.setItem(LEVEL_KEY, l);
    } catch {
      /* niente memoria: va bene lo stesso */
    }
  };
  const [matchMode, setMatchMode] = useState<MatchMode>(CLASSIC); // modalità della partita in corso
  const [pick, setPick] = useState<{ mode: MatchMode; daily: boolean } | null>(null); // scelta delle card a tema
  // sfida tra amici
  const [lobby, setLobby] = useState<PvpInfo | null>(null); // sfida creata, in attesa dell'amico
  const [opponent, setOpponent] = useState<string | null>(null); // nome dell'amico durante la partita
  const [opponentDev, setOpponentDev] = useState(false); // l'avversario è lo sviluppatore del gioco
  const [opponentTag, setOpponentTag] = useState<PlayerTagId | null>(null);
  const [series, setSeries] = useState<PvpInfo | null>(null); // serie al meglio di 3 in corso
  const [matchGame, setMatchGame] = useState(0); // partita della serie mostrata
  const [matchKey, setMatchKey] = useState(0); // cambia a ogni nuova partita (ricrea la schermata)
  const [friendAdded, setFriendAdded] = useState(false);
  // sfida e missioni di oggi (si rigenerano da sole quando cambia il giorno)
  const today = todayKey();
  const challenge = useMemo(() => dailyChallenge(today), [today]);
  const missions = missionsFor(progress.missions, progress.owned, today);
  // salva subito le missioni del giorno, così non cambiano se nel frattempo la collezione cambia
  useEffect(() => {
    if (progress.missions?.date !== today)
      setProgress((p) => ({
        ...p,
        missions: missionsFor(p.missions, p.owned, today),
      }));
  }, [today, progress.missions?.date, setProgress]);
  const [toast, setToast] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [intro, setIntro] = useState(() => !onboardingDone());
  // giro guidato dell'app dopo il tutorial (passo corrente, null = chiuso)
  const [tourStep, setTourStep] = useState<number | null>(null);
  // profilo: creazione (anche da "Crea il tuo profilo") o modifica, e codice di recupero da mostrare
  const [profileEditor, setProfileEditor] = useState<{ mode: "create" | "edit" | "complete"; auto?: boolean } | null>(null);
  // il gioco è pronto: la busta dell'animazione di apertura (in index.html) si può togliere
  useEffect(() => {
    (window as Window & { __introReady?: () => void }).__introReady?.();
  }, []);
  const account = useAccount(progress, setProgressRaw, setToast);
  // nessun profilo: alla prima apertura (dopo il tutorial) si apre la creazione del profilo;
  // account ripreso con il codice: si completa con nickname e avatar
  useEffect(() => {
    if (intro || tourStep !== null || profileEditor) return;
    if (account.incomplete) setProfileEditor({ mode: "complete", auto: true });
    else if (account.needsProfile) setProfileEditor({ mode: "create", auto: true });
  }, [account.needsProfile, account.incomplete, intro, tourStep, profileEditor]);

  // rientro automatico con Play Giochi: si chiude la creazione del profilo aperta da sola e si saluta
  useEffect(() => {
    if (!account.playGamesSignIns) return;
    setProfileEditor((cur) => (cur?.auto && cur.mode === "create" ? null : cur));
    setToast(t("acc_playGamesWelcome", { name: account.profile?.nickname ?? "" }));
  }, [account.playGamesSignIns]); // eslint-disable-line react-hooks/exhaustive-deps

  // obiettivi di Play Giochi: si mandano quando avanzano (solo con i progressi del server)
  useEffect(() => {
    if (!account.online) return;
    const id = setTimeout(() => syncAchievements(progress, !!account.profile?.favorite, account.accountId), 1500);
    return () => clearTimeout(id);
  }, [progress, account.online, account.profile, account.accountId, account.playGamesSignIns]);

  useEffect(() => saveProgress(progress), [progress]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(id);
  }, [toast]);

  // Tasto indietro di Android: chiude pannelli e torna alla home prima di uscire dall'app.
  const backRef = useRef<() => void>(() => {});
  backRef.current = () => {
    if (intro) return;
    if (tourStep !== null) setTourStep(null);
    else if (settings) setSettings(false);
    else if (screen === "match") {
      void askConfirm(
        t(opponent ? "pv_quitConfirm" : "m_quitConfirm", {
          name: opponent ?? "",
        }),
        { danger: true, confirmLabel: t("m_quit") }
      ).then((ok) => ok && quitMatch());
    } else if (screen === "friend" && lobby) cancelLobby();
    else if (screen !== "home") setScreen("home");
    else NativeApp.minimizeApp();
  };
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const sub = NativeApp.addListener("backButton", () => backRef.current());
    return () => {
      sub.then((s) => s.remove());
    };
  }, []);

  // con l'accesso fatto ogni azione passa dal server, che risponde con la collezione aggiornata
  async function server(req: GameRequest): Promise<GameResponse | null> {
    try {
      const res = await account.track(callGame(req));
      if (res.progress) setProgressRaw(res.progress);
      return res;
    } catch (e) {
      setToast(errorMessage(e));
      if (e instanceof ApiError && e.code === "no_profile") account.resync();
      return null;
    }
  }

  const progressRef = useRef(progress);
  progressRef.current = progress;
  const rewardsRef = useRef<MatchRewards | null>(null);
  // premi dell'ultima partita, mostrati a fine partita
  const [rewards, setRewardsState] = useState<MatchRewards | null>(null);
  // monete in più prese con il video a fine gara (null = video non ancora guardato)
  const [bonusGot, setBonusGot] = useState<number | null>(null);
  const setRewards = (r: MatchRewards | null) => {
    rewardsRef.current = r;
    setRewardsState(r);
    setBonusGot(null);
  };
  // ultima partita contro la CPU, per la rivincita
  const lastStart = useRef<{ deck: Card[]; slot: number; mode: MatchMode } | null>(null);
  const [starting, setStarting] = useState(false);
  // pagina Mazzi aperta su un mazzo preciso (es. il mazzo della Ranked da sistemare)
  const [builderSlot, setBuilderSlot] = useState<number | null>(null);

  // partita contro la CPU con il mazzo in uso: se è incompleto lo completiamo noi, se non è valido si va ai mazzi
  // Partita veloce: nella classica si gioca subito con il mazzo in uso (se è incompleto lo completiamo noi,
  // se non è valido si va ai mazzi); nelle partite a tema e nella sfida del giorno prima si scelgono le card adatte.
  function play(daily = false) {
    // sfida del giorno senza abbastanza card del tema: si gioca subito con il mazzo in prestito
    if (daily && !modeReady(themeMode(challenge.theme), ownedCards(progress)).ok) {
      void startMatch(dailyLoanDeck(challenge), activeSlot(progress), true, themeMode(challenge.theme), true);
      return;
    }
    if (daily || mode.kind !== "classic") {
      setPick({ mode: daily ? themeMode(challenge.theme) : mode, daily });
      go("pick");
      return;
    }
    const slot = activeSlot(progress);
    let deck = savedDeck(progress, slot);
    if (deck.length < DECK_SIZE) deck = autoFillDeck(progress, deck, Math.random, otherDecks(progress, slot));
    if (deck.length < DECK_SIZE) return;
    const all = savedDecks(progress).map((d, i) => (i === slot ? deck : d));
    if (decksProblems(all, slot).length) {
      setToast(t("toast_decksSimilar", { n: slot + 1, m: MIN_DIFFERENT }));
      go("builder");
      return;
    }
    if (deckProblems(deck, CLASSIC, FREE_CAPS).length) {
      setToast(t("toast_deckInvalid", { n: slot + 1 }));
      go("builder");
      return;
    }
    void startMatch(deck, slot, false, CLASSIC);
  }

  async function startMatch(
    deck: Card[],
    slot: number,
    daily: boolean,
    matchMode: MatchMode,
    loan = false
  ) {
    const ids = deck.map((c) => c.id);
    const classic = matchMode.kind === "classic";
    const hand = rules === "hand" && !daily; // la sfida del giorno resta con le regole classiche
    setRewards(null);
    lastStart.current = daily ? null : { deck, slot, mode: matchMode };
    setDailyMode(daily);
    setMatchMode(matchMode);
    if (account.online) {
      if (starting) return;
      setStarting(true);
      const res = await server({
        action: "match_start",
        deck: ids,
        daily,
        date: today,
        slot,
        mode: matchMode,
        ...(loan ? { loan: true } : {}),
        ...(hand ? { hand: true } : {}),
        ...(!daily ? { level } : {}),
      });
      setStarting(false);
      if (!res?.match || !res.view) {
        setDailyMode(false);
        return;
      }
      const id = res.match;
      setDriver({
        start: res.view,
        async play(stat, move) {
          const r = await account.track(
            callGame({
              action: "match_play",
              match: id,
              stat,
              ...(move ? { card: move.card, ...(move.jolly ? { jolly: move.jolly } : {}) } : {}),
            })
          );
          if (r.progress) setProgressRaw(r.progress);
          if (r.rewards) setRewards(r.rewards);
          return r.view!;
        },
        async pass() {
          return (await account.track(callGame({ action: "match_pass", match: id }))).view!;
        },
        quit() {
          void callGame({ action: "match_quit", match: id }).catch(() => {});
        },
      });
    } else {
      setProgress((p) => ({
        // ricorda il mazzo per la prossima volta (solo nella classica: gli altri sono mazzi a tema)
        ...(classic
          ? withDecks(p, deckSlots(p).map((d, i) => (i === slot ? ids : d)), slot)
          : p),
        // la sfida del giorno si considera giocata appena parte: abbandonarla non dà un secondo tentativo
        daily: daily ? startDaily(p.daily, today) : p.daily,
      }));
      const state = newMatch(
        deck,
        daily
          ? challenge.cpuDeck
          : buildCpuDeck(
              deck,
              Math.random,
              PLAYABLE_CARDS.filter((c) => fitsMode(matchMode, c)),
              CPU_LEVEL[level].candidates
            ),
        Math.random,
        "player",
        hand ? HAND_SIZE : undefined,
        daily ? undefined : level
      );
      setDriver(
        localDriver(
          state,
          (final) => {
            const end = applyMatchEnd(progressRef.current, final, today, {
              daily,
            });
            setProgress(end.progress);
            setRewards(end.rewards);
          },
          (kind) => {
            const next = spendBoost(progressRef.current, kind);
            if (!next) return false;
            progressRef.current = next;
            setProgress(next);
            return true;
          }
        )
      );
    }
    setMatchKey((k) => k + 1);
    setScreen("match");
  }

  // Sfida tra amici (al meglio di 3): la partita la arbitra il server, l'avversario gioca dal suo telefono.
  const liveRef = useRef<{ id: string; live: Live } | null>(null);
  const closeLive = () => {
    liveRef.current?.live.close();
    liveRef.current = null;
  };
  function pvpDriver(
    id: string,
    first: GameResponse,
    game: number
  ): MatchDriver {
    let last = first.view!;
    let stopped = false;
    // avvisi istantanei della sfida: la mossa dell'amico arriva subito, senza aspettare il controllo successivo
    // (le 3 partite della serie usano lo stesso canale)
    if (liveRef.current?.id !== id) {
      closeLive();
      liveRef.current = { id, live: listen(pvpTopic(id)) };
    }
    const live = liveRef.current!.live;
    const adopt = (r: GameResponse): MatchView => {
      if (r.progress) setProgressRaw(r.progress);
      if (r.rewards) setRewards(r.rewards);
      if (r.pvp) setSeries(r.pvp);
      last = {
        ...r.view!,
        opponentLeft: r.pvp?.opponentLeft,
        sinceMove: r.pvp?.sinceMove ?? undefined,
      };
      return last;
    };
    const state = () =>
      account.track(callGame({ action: "pvp_state", match: id, game }));
    return {
      start: adopt(first),
      async play(stat, move) {
        // Strategica (gara classificata): la mossa è segreta; il round si gioca quando sceglie anche l'avversario
        if (stat || move) {
          const before = last.round;
          try {
            adopt(
              await account.track(
                callGame({
                  action: "pvp_play",
                  match: id,
                  game,
                  ...(stat ? { stat } : {}),
                  ...(move ? { card: move.card, ...(move.jolly ? { jolly: move.jolly } : {}) } : {}),
                })
              )
            );
          } catch (e) {
            // il tempo era scaduto e il server ha già scelto per te: si riparte dallo stato vero
            if (
              e instanceof ApiError &&
              ["not_your_turn", "bad_stat", "bad_card", "match_finished", "busy"].includes(
                e.code
              )
            )
              adopt(await state());
            else throw e;
          }
          if (last.round !== before || last.outcome || !move) return last;
        }
        // turno dell'amico: si aspetta la sua mossa (o la scelta automatica allo scadere del tempo)
        let failures = 0;
        for (;;) {
          await live.wait(3000); // segnale dal server, o comunque un controllo ogni 3 secondi
          if (stopped) return last;
          try {
            const r = await state();
            failures = 0;
            // nuova mossa, oppure l'amico ha lasciato scadere il tempo e la scelta è passata a te
            if (r.view && (r.view.round !== last.round || r.view.chooser !== last.chooser || r.view.outcome))
              return adopt(r);
          } catch (e) {
            if (++failures >= 3) throw e;
          }
        }
      },
      async pass() {
        try {
          return adopt(await account.track(callGame({ action: "pvp_pass", match: id, game })));
        } catch (e) {
          // il server ha già deciso (tempo scaduto anche lì, o mossa arrivata): si riparte dallo stato vero
          if (e instanceof ApiError && ["not_your_turn", "match_finished", "busy"].includes(e.code))
            return adopt(await state());
          throw e;
        }
      },
      quit() {
        stopped = true;
        closeLive();
        void callGame({ action: "pvp_quit", match: id }).catch(() => {});
      },
    };
  }

  function startPvp(res: GameResponse | null, name?: string | null) {
    if (!res?.pvp || !res.view) return;
    setRewards(null);
    lastStart.current = null;
    setLobby(null);
    setInvite(null);
    setFriendAdded(false);
    setOpponent(res.pvp.opponent ?? name ?? t("fr_opponent"));
    setOpponentDev(!!res.pvp.opponentDev);
    setOpponentTag(res.pvp.opponentTag ?? null);
    setMatchGame(res.pvp.game);
    setDriver(pvpDriver(res.pvp.id, res, res.pvp.game));
    setMatchKey((k) => k + 1);
    setScreen("match");
  }

  // crea la sfida con i 3 mazzi salvati: invito diretto a un amico, oppure codice da condividere
  async function createPvp(friend?: Friend) {
    if (starting) return;
    setStarting(true);
    if (!(await ensureDecks())) {
      setStarting(false);
      return;
    }
    const res = await server({
      action: "pvp_create",
      date: today,
      invite: friend?.id,
    });
    setStarting(false);
    if (res?.pvp) setLobby({ ...res.pvp, opponent: friend?.name ?? null });
  }

  // Per la sfida tra amici servono 3 mazzi validi: se mancano li completiamo noi, così si entra subito in partita.
  async function ensureDecks(): Promise<boolean> {
    if (seriesDecks(progress)) return true;
    const decks = autoFillDecks(progress);
    if (decks.some((d) => d.length < DECK_SIZE || deckProblems(d, CLASSIC, FREE_CAPS).length) || decksProblems(decks).length) {
      setToast(t("fr_decksNeeded", { n: DECK_SLOTS }));
      go("builder");
      return false;
    }
    const ids = decks.map((d) => d.map((c) => c.id));
    setProgress((p) => withDecks(p, ids, activeSlot(p)));
    return !!(await server({
      action: "set_decks",
      decks: ids,
      active: activeSlot(progress),
    }));
  }

  async function joinPvp(code: string) {
    if (starting) return;
    setStarting(true);
    if (await ensureDecks())
      startPvp(await server({ action: "pvp_join", code, date: today }));
    setStarting(false);
  }

  // link di una sfida (…/?sfida=CODICE): appena hai fatto l'accesso entri nella partita
  const [linkCode, setLinkCode] = useState(() => takeChallengeCode());
  useEffect(() => {
    if (!linkCode) return;
    if (!account.online) {
      setScreen("friend"); // da lì si crea il profilo, poi si entra
      return;
    }
    if (account.status !== "saved") return; // prima la collezione dal server
    setLinkCode(null);
    clearChallengeCode();
    void joinPvp(linkCode);
  }, [linkCode, account.online, account.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Gara classificata: coda per trovare un avversario con punti simili (con il mazzo in uso) ----
  const [queue, setQueue] = useState<QueueInfo | null>(null);
  // risposta del server: avversario trovato (si gioca) oppure ancora in coda
  function onQueue(res: GameResponse | null) {
    if (res?.pvp && res.view) {
      setQueue(null);
      sfx("select");
      haptic("success");
      startPvp(res);
      return true;
    }
    if (res?.queue) setQueue(res.queue);
    return false;
  }

  async function startRanked() {
    if (starting || queue) return;
    // si gioca con il mazzo della Ranked scelto (4 o 5); finché non è completo, con il mazzo in uso
    const deck = rankedDeck(progress);
    const rankedTab = DECK_SLOTS + rankedActiveSlot(progress);
    if (deck.length < DECK_SIZE) {
      setToast(t("rk_deckNeeded"));
      setBuilderSlot(rankedTab);
      go("builder");
      return;
    }
    // in Ranked il mazzo deve rispettare i limiti del campionato (fuori dalla Ranked le Oro sono libere)
    if (deckProblems(deck, CLASSIC, deckCapsOf(progress)).length) {
      setToast(t("rk_deckLeague", { league: leagueName(leagueOf(progress.ranked?.points ?? 0), t) }));
      setBuilderSlot(rankedTab);
      go("builder");
      return;
    }
    setStarting(true);
    onQueue(await server({ action: "ranked_join", date: today }));
    setStarting(false);
  }

  async function cancelQueue() {
    setQueue(null);
    // preso da un avversario proprio adesso: la gara è già iniziata
    onQueue(await callGame({ action: "ranked_cancel" }).catch(() => null));
  }

  // in coda: il server avvisa quando un avversario ti ha preso; in ogni caso si controlla ogni pochi secondi
  // (il controllo dice anche al server che sei ancora lì)
  const queued = !!queue;
  useEffect(() => {
    if (!queued) return;
    let alive = true;
    const uid = account.accountId;
    const live = uid ? listen(userTopic(uid)) : null;
    void (async () => {
      while (alive) {
        if (live) await live.wait(QUEUE_POLL_MS);
        else await new Promise((r) => setTimeout(r, QUEUE_POLL_MS));
        if (!alive) return;
        try {
          const r = await callGame({ action: "ranked_poll" });
          if (alive && onQueue(r)) return;
        } catch (e) {
          // fuori dalla coda (es. app rimasta in pausa a lungo): si rientra
          if (alive && e instanceof ApiError && e.code === "not_queued") {
            const r = await callGame({ action: "ranked_join", date: today }).catch(() => null);
            if (alive && onQueue(r)) return;
          }
        }
      }
    })();
    return () => {
      alive = false;
      live?.close();
    };
  }, [queued]); // eslint-disable-line react-hooks/exhaustive-deps

  // inviti: link …/?invito=CODICE ricordato fino alla creazione del profilo
  useEffect(() => {
    takeInviteCode();
  }, []);
  // nuovo campionato raggiunto: animazione d'ingresso (una volta, fuori dalla partita)
  const reachedLeague = leagueOf(progress.ranked?.points ?? 0);
  const [leagueIntro, setLeagueIntro] = useState<number | null>(null);
  // popup Novità: una volta sola per account (lo segna il server, che fa partire anche l'evento inviti)
  const [newsClosed, setNewsClosed] = useState(false);
  const showNews =
    !newsClosed && !intro && tourStep === null && !profileEditor && account.online && account.profile !== null &&
    (account.status === "saved" || account.status === "saving") && progress.news?.seen !== NEWS_ID;
  // messaggio personale dello sviluppatore, una volta sola, entrando in Ranked
  const [shoutClosed, setShoutClosed] = useState(false);
  const showShout =
    !shoutClosed && !showNews && screen === "ranked" && account.online && hasShout(account.tag) && progress.news?.shout !== account.tag;
  function closeShout() {
    setShoutClosed(true);
    void server({ action: "shout_seen" });
  }
  function closeNews() {
    setNewsClosed(true);
    void server({ action: "news_seen", id: NEWS_ID });
  }
  useEffect(() => {
    if (screen === "match") return;
    const key = "f1-card-battle:league-seen";
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null && reachedLeague > Number(raw)) setLeagueIntro(reachedLeague);
      if (raw === null || reachedLeague !== Number(raw)) localStorage.setItem(key, String(reachedLeague));
    } catch {
      /* niente memoria: niente animazione */
    }
  }, [reachedLeague, screen]);

  // un amico si è iscritto con il tuo codice: avviso (una volta)
  useEffect(() => {
    const n = progress.referrals ?? 0;
    const key = "f1-card-battle:referrals-seen";
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null && n > Number(raw))
        setToast(t("inv_reward", { n: (n - Number(raw)) * REFERRAL_PACKS }));
      if (raw === null || n > Number(raw)) localStorage.setItem(key, String(n));
    } catch {
      /* niente memoria: niente avviso */
    }
  }, [progress.referrals]); // eslint-disable-line react-hooks/exhaustive-deps

  function cancelLobby(declined = false) {
    if (declined)
      setToast(t("fr_declined", { name: lobby?.opponent ?? t("fr_opponent") }));
    else if (lobby)
      void callGame({ action: "pvp_quit", match: lobby.id }).catch(() => {});
    setLobby(null);
  }

  // inviti degli amici: il server li segnala a ogni "ping" (che serve anche per il pallino verde)
  const [invite, setInvite] = useState<Invite | null>(null);
  const [onlineNow, setOnlineNow] = useState<number | null>(null); // giocatori online (dal ping)
  const dismissed = useRef(new Set<string>());
  const busyRef = useRef(false);
  busyRef.current = screen === "match" || !!lobby;
  useEffect(() => {
    if (!account.online) return;
    const ping = () => {
      if (document.visibilityState !== "visible") return;
      callGame({ action: "ping" })
        .then((r) => {
          if (typeof r.online === "number") setOnlineNow(r.online);
          const next = (r.invites ?? []).find(
            (i) => !dismissed.current.has(i.id)
          );
          if (next && !busyRef.current) {
            setInvite((cur) => {
              if (!cur) {
                sfx("select");
                haptic("medium");
              }
              return next;
            });
          }
        })
        .catch(() => {});
    };
    ping();
    // l'invito di un amico arriva subito (segnale dal server); il ping ogni 20 secondi tiene acceso il pallino verde
    const uid = account.accountId;
    const live = uid ? listen(userTopic(uid), ping) : null;
    const id = setInterval(ping, 20_000);
    document.addEventListener("visibilitychange", ping);
    return () => {
      live?.close();
      clearInterval(id);
      document.removeEventListener("visibilitychange", ping);
    };
  }, [account.online, account.accountId]);

  async function acceptInvite() {
    if (!invite || starting) return;
    dismissed.current.add(invite.id);
    setStarting(true);
    const res = (await ensureDecks())
      ? await server({ action: "pvp_accept", match: invite.id, date: today })
      : null;
    setStarting(false);
    if (res) startPvp(res, invite.from);
    else setInvite(null);
  }

  function declineInvite() {
    if (!invite) return;
    dismissed.current.add(invite.id);
    void callGame({ action: "pvp_decline", match: invite.id }).catch(() => {});
    setInvite(null);
  }

  async function addFriend() {
    if (!series) return;
    if (await server({ action: "friend_add", match: series.id })) {
      setFriendAdded(true);
      setToast(t("fr_added", { name: opponent ?? t("fr_opponent") }));
    }
  }

  // i 3 mazzi salvati (stile Clash Royale)
  // e i 2 mazzi della Ranked (4 e 5), salvati a parte
  function saveDecks(decks: string[][], active: number, ranked?: string[][], rankedActive?: number) {
    setProgress((p) => {
      const next = withDecks(p, decks, active);
      return ranked ? withRankedDecks(next, ranked, rankedActive) : next;
    });
    if (account.online)
      void server(ranked ? { action: "set_decks", decks, active, ranked, rankedActive } : { action: "set_decks", decks, active });
  }

  // "Continua" a fine partita: i premi sono già stati assegnati all'ultimo round.
  // Nella sfida tra amici, se la serie non è finita si passa alla partita successiva.
  async function finishMatch() {
    if (series && series.status === "playing" && driver) {
      const res = await server({
        action: "pvp_state",
        match: series.id,
        game: series.game,
      });
      if (res) startPvp(res, opponent);
      return;
    }
    const r = rewardsRef.current;
    closeLive();
    setDriver(null);
    setDailyMode(false);
    setOpponent(null);
    setSeries(null);
    if (r?.dailyWon)
      setToast(t("toast_dailyWon", { c: DAILY_REWARD_CREDITS }));
    else if (r?.missionsCompleted) setToast(t("mis_completed"));
    else if (r?.packEarned)
      setToast(t("toast_packEarned", { n: WINS_PER_PACK }));
    else if (r?.ranked?.promoted !== undefined)
      setToast(t("rk_promoted", { league: leagueName(r.ranked.promoted, t) }));
    setScreen(r?.packEarned || r?.dailyWon || r?.ranked?.packs ? "packs" : "home");
  }

  // Rivincita: stessa modalità e stesso mazzo, contro un nuovo mazzo della CPU.
  function rematch() {
    const last = lastStart.current;
    if (!last) return;
    const r = rewardsRef.current;
    if (r?.missionsCompleted) setToast(t("mis_completed"));
    else if (r?.packEarned)
      setToast(t("toast_packEarned", { n: WINS_PER_PACK }));
    void startMatch(last.deck, last.slot, false, last.mode);
  }

  function quitMatch() {
    driver?.quit();
    closeLive();
    setDriver(null);
    setDailyMode(false);
    setOpponent(null);
    setSeries(null);
    setScreen("home");
  }

  async function claim(i: number) {
    let credits = 0;
    if (account.online)
      credits =
        (await server({ action: "claim_mission", index: i, date: today }))
          ?.credits ?? 0;
    else {
      const res = claimMission(missions, i);
      credits = res.credits;
      if (credits)
        setProgress((p) =>
          bumpStats({ ...p, missions: res.missions, credits: p.credits + credits }, { missions: 1 }),
        );
    }
    if (!credits) return;
    sfx("roundWin");
    haptic("success");
    setToast(t("toast_claimed", { n: credits }));
  }

  // card del giorno del negozio
  async function buyStoreCard(card: Card) {
    const price = storePrice(card);
    if (
      !(await askConfirm(
        t("shop_confirm", { name: `${card.driver.name} · ${card.team.name}` }),
        { confirmLabel: `${coin()} ${price}` }
      ))
    )
      return;
    let career = false;
    if (account.online) {
      const res = await server({
        action: "buy_store",
        card: card.id,
        date: today,
      });
      if (!res) return;
      career = !!res.unlockedCareers?.length;
    } else {
      const res = buyFromStore(progress, card.id, today);
      if (!res) return;
      setProgress(res.progress);
      career = res.unlockedCareers.length > 0;
    }
    sfx("rare");
    haptic("success");
    const name = `${card.driver.name} · ${card.team.name}`;
    setToast(
      career
        ? t("toast_boughtCareer", { driver: card.driver.name })
        : t("toast_bought", { card: name })
    );
  }

  // le card del giorno si scelgono quando apri il negozio (sul server, se hai fatto l'accesso)
  useEffect(() => {
    if (screen !== "packs" || progress.store?.date === today) return;
    if (account.online) void server({ action: "store", date: today });
    else
      setProgress((p) => ({ ...p, store: storeFor(p.store, p.owned, today) }));
  }, [screen, today, account.online, progress.store?.date]); // eslint-disable-line react-hooks/exhaustive-deps

  async function applyJolly(card: Card) {
    let career = false;
    if (account.online) {
      const res = await server({ action: "use_jolly", card: card.id });
      if (!res) return;
      career = !!res.unlockedCareers?.length;
    } else {
      const res = spendJolly(progress, card);
      if (!res) return;
      setProgress(res.progress);
      career = res.unlockedCareers.length > 0;
    }
    const name = `${card.driver.name} · ${card.team.name}`;
    setToast(
      career
        ? t("toast_jollyCareer", { card: name })
        : t("toast_jolly", { card: name })
    );
  }

  async function open(kind?: "premium" | "team"): Promise<OpenedPack | null> {
    if (kind) {
      // Premium o Scuderia: si compra e si apre subito
      if (account.online) {
        const pack = (await server({ action: "buy_pack", kind, date: today }))
          ?.pack;
        if (!pack) return null;
        return {
          added: pack.added.map((a) => ({
            card: CARD_BY_ID.get(a.card)!,
            duplicate: a.duplicate,
            credits: a.credits,
          })),
          unlockedCareers: pack.unlockedCareers.map(
            (id) => CARD_BY_ID.get(id)!
          ),
          jolly: pack.jolly,
        };
      }
      const res = buyAndOpen(progress, kind, today);
      if (res)
        setProgress({
          ...res.progress,
          missions: missionsAfterPack(
            missionsFor(res.progress.missions, res.progress.owned, today)
          ),
        });
      return res;
    }
    if (account.online) {
      const pack = (await server({ action: "open_pack", date: today }))?.pack;
      if (!pack) return null;
      return {
        added: pack.added.map((a) => ({
          card: CARD_BY_ID.get(a.card)!,
          duplicate: a.duplicate,
          credits: a.credits,
        })),
        unlockedCareers: pack.unlockedCareers.map((id) => CARD_BY_ID.get(id)!),
        jolly: pack.jolly,
      };
    }
    const res = openPack(progress);
    if (res)
      setProgress({
        ...res.progress,
        missions: missionsAfterPack(
          missionsFor(res.progress.missions, res.progress.owned, today)
        ),
      });
    return res;
  }

  // premio giornaliero (negozio)
  async function claimLoginReward() {
    const local = claimLogin(progress, today);
    if (!local) return;
    if (account.online) {
      if (!(await server({ action: "login_reward", date: today }))) return;
    } else setProgress(local.progress);
    sfx("rare");
    haptic("success");
    setToast(t("lr_got", { n: local.day }));
  }

  // video con premio: il premio arriva dal server dopo la conferma di Google, che a volte tarda qualche secondo.
  // Negozio (ad_reward, crediti fissi) e fine gara (ad_match_bonus, monete della gara ×2 o ×3).
  const [adBusy, setAdBusy] = useState(false);
  const watchAd = () =>
    playAd("ad_reward", () => setToast(t("ad_got", { n: AD_CREDITS })));
  const watchMatchAd = () =>
    playAd("ad_match_bonus", (extra) => {
      setBonusGot(extra);
      setToast(t("ad_got", { n: extra }));
    });
  async function playAd(action: "ad_reward" | "ad_match_bonus", onOk: (credits: number) => void) {
    if (adBusy) return;
    setAdBusy(true);
    try {
      let nonce: string | null;
      try {
        nonce = await watchRewardedAd();
      } catch {
        setToast(t("ad_unavailable"));
        return;
      }
      if (!nonce) return; // chiuso prima della fine
      for (let i = 0; ; i++) {
        try {
          const res = await account.track(callGame({ action, nonce, date: today }));
          if (res.progress) setProgressRaw(res.progress);
          sfx("rare");
          haptic("success");
          onOk(res.credits ?? 0);
          return;
        } catch (e) {
          if (e instanceof ApiError && e.code === "ad_not_verified" && i < 7) {
            await new Promise((r) => setTimeout(r, 2000));
            continue;
          }
          setToast(errorMessage(e));
          return;
        }
      }
    } finally {
      setAdBusy(false);
    }
  }
  // consenso privacy e avvio degli annunci, quando il giocatore è entrato nel gioco (dopo tutorial e profilo)
  useEffect(() => {
    if (account.online && !intro && !profileEditor && adsAvailable()) void initAds();
  }, [account.online, intro, profileEditor]);

  // jolly di gara al mercato
  async function buyRaceJolly(kind: JollyKind) {
    if (account.online) {
      if (!(await server({ action: "buy_boost", kind }))) return;
    } else {
      const next = buyBoost(progress, kind);
      if (!next) return;
      setProgress(next);
    }
    sfx("tap");
    haptic("success");
    setToast(t("rj_bought", { name: t(kind === "drs" ? "rj_drs" : "rj_sc"), n: boostsOf(progress, kind) + 1 }));
  }

  function buyOnePack() {
    if (account.online) void server({ action: "buy_pack" });
    else {
      const next = buyPack(progress);
      if (next) setProgress(next);
    }
  }

  async function reset() {
    if (
      !(await askConfirm(t("reset_confirm"), {
        danger: true,
        confirmLabel: t("reset"),
      }))
    )
      return;
    resetProgress();
    setProgress(starterProgress());
    setSettings(false);
    setScreen("home");
  }

  // Eliminazione dell'account (richiesta da Google Play): due conferme, poi si cancella tutto anche sul server
  // e si riparte da zero sul telefono.
  async function deleteAccount() {
    const name = account.profile?.nickname ?? "";
    if (!(await askConfirm(t("del_confirm1", { name }), { danger: true, confirmLabel: t("del_continue") }))) return;
    if (!(await askConfirm(t("del_confirm2"), { danger: true, confirmLabel: t("del_button") }))) return;
    try {
      await account.deleteAccount();
    } catch (e) {
      setToast(errorMessage(e));
      return;
    }
    resetProgress();
    setProgress(starterProgress());
    setSettings(false);
    setScreen("home");
    setToast(t("del_done"));
  }

  // Uscita dall'account su questo telefono: l'account resta e si rientra con username e codice.
  async function logout() {
    if (!(await askConfirm(t("acc_logoutConfirm", { user: account.username ?? "" }), { confirmLabel: t("acc_logout") }))) return;
    await account.logout();
    resetProgress();
    setProgress(starterProgress());
    setSettings(false);
    setScreen("home");
  }

  // cambio schermata dai pulsanti di navigazione, con tocco sonoro e vibrazione leggera
  // il Negozio si può aprire già sui jolly di gara (dall'ottavo posto del mazzo)
  const [shopJolly, setShopJolly] = useState(false);
  const go = (s: Screen) => {
    if (s !== "builder") setBuilderSlot(null);
    if (s !== screen) {
      sfx("tap");
      haptic("light");
    }
    setScreen(s);
  };
  useEffect(() => {
    if (tourStep !== null) go(TOUR_STEPS[tourStep].screen);
  }, [tourStep]); // eslint-disable-line react-hooks/exhaustive-deps

  // serie al meglio di 3: punteggio, pallini delle partite e "aggiungi agli amici" a fine serie
  const seriesWins = {
    me: series?.results.filter((r) => r === "player").length ?? 0,
    opp: series?.results.filter((r) => r === "cpu").length ?? 0,
  };
  const ranked = series?.bestOf === 1;
  const seriesExtra = series ? (
    <div className="series">
      {ranked ? (
        rewards?.ranked && <RankedOutcome result={rewards.ranked} />
      ) : (
      <>
      <div className="series-dots">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={series.results[i] ? `rd-${series.results[i]}` : ""}
          />
        ))}
      </div>
      <b>
        {series.status === "finished"
          ? series.opponentLeft
            ? t("sr_wonLeft")
            : series.seriesOutcome === "player"
            ? t("sr_won", { a: seriesWins.me, b: seriesWins.opp })
            : series.seriesOutcome === "cpu"
            ? t("sr_lost", {
                name: opponent ?? "",
                a: seriesWins.me,
                b: seriesWins.opp,
              })
            : t("sr_draw", { a: seriesWins.me, b: seriesWins.opp })
          : t("sr_score", { a: seriesWins.me, b: seriesWins.opp })}
      </b>
      </>
      )}
      {series.status === "finished" &&
        !series.opponentIsFriend &&
        !series.bot &&
        !friendAdded && (
          <button className="btn ghost friend-btn" onClick={addFriend}>
            <UserPlus size={16} />{" "}
            {t("fr_add", { name: opponent ?? t("fr_opponent") })}
          </button>
        )}
    </div>
  ) : undefined;

  // sezione Ranked: schede Campionato / Amici
  const socialTabs = (
    <SocialTabs
      value={screen === "friend" ? "friends" : screen === "market" ? "market" : "league"}
      onChange={(v) => go(v === "friends" ? "friend" : v === "market" ? "market" : "ranked")}
    />
  );

  const inMatch = screen === "match";
  // musica: brano "partita" durante la partita, i due jazz alternati nel resto del gioco
  useEffect(() => setMusicMode(inMatch ? "match" : "menu"), [inMatch]);
  const tab: Tab | null =
    screen === "home" ||
    screen === "collection" ||
    screen === "packs" ||
    screen === "builder" ||
    screen === "ranked"
      ? screen
      : screen === "friend" || screen === "market"
      ? "ranked"
      : screen === "pick"
      ? "home"
      : null;

  return (
    <div className={`app ${inMatch ? "in-match" : ""}`}>
      {season.season && !inMatch && <SeasonFx season={season.season} />}
      {leagueIntro !== null && !inMatch && <LeagueIntro league={leagueIntro} onDone={() => setLeagueIntro(null)} />}
      {!inMatch && (
        <header className="hud">
          <button className="brand" onClick={() => setScreen("home")}>
            <img className="brand-logo" src="./logo-card.png" alt="Driver Clash" />
            <span className="brand-name">Driver Clash</span>
            {season.season && (
              <span className="season-badge" title={t(`season_${season.season}`)}>
                {SEASON_MARK[season.season]}
              </span>
            )}
          </button>
          <div className="hud-chips">
            <span className="chip-stat" title={t("hud_credits")}>
              {coin()} <b>{progress.credits}</b>
            </span>
            {progress.jolly > 0 && (
              <span className="chip-stat" title={t("hud_jolly")}>
                🃏 <b>{progress.jolly}</b>
              </span>
            )}
            <button
              className="icon-btn"
              onClick={() => setSettings(true)}
              aria-label={t("nav_settings")}
            >
              {account.profile ? (
                <PlayerAvatar avatar={account.profile.avatar} size={34} />
              ) : (
                <Settings size={22} />
              )}
            </button>
          </div>
        </header>
      )}

      <main className="content">
        <Suspense fallback={<div className="screen-loading" />}>
          {screen === "home" && season.season && (
            <div className="season-banner">
              <span className="mark">{SEASON_MARK[season.season]}</span>
              <span>
                {t(`season_${season.season}`)}
                <small>{t(`season_${season.season}_sub`)}</small>
              </span>
            </div>
          )}
          {screen === "home" && (
            <HomeScreen
              progress={progress}
              account={account}
              challenge={challenge}
              missions={missions}
              mode={mode}
              onMode={setMode}
              rules={rules}
              onRules={setRules}
              level={level}
              onLevel={setLevel}
              onPlay={() => play()}
              onDeck={(i) =>
                saveDecks(deckSlots(progress), i)
              }
              onDaily={() => play(true)}
              onFriend={() => go("friend")}
              onRanked={() => go("ranked")}
              onLeagues={() => go("ranked")}
              rankedBusy={starting || !!queue}
              onClaim={claim}
              onPacks={() => go("packs")}
              onProfile={() => setProfileEditor({ mode: "create" })}
            />
          )}
          {screen === "builder" && (
            <DeckBuilderScreen
              progress={progress}
              onSave={saveDecks}
              startSlot={builderSlot ?? undefined}
              onShopJolly={() => {
                setShopJolly(true);
                go("packs");
              }}
            />
          )}
          {screen === "pick" && pick && (
            <DeckBuilderScreen
              key={JSON.stringify(pick)}
              progress={progress}
              mode={pick.mode}
              title={t("mode_pick", { n: DECK_SIZE })}
              banner={
                pick.daily
                  ? `${t("daily_vs", {
                      theme: themeLabel(challenge.theme, t),
                    })} — ${t("daily_cpuDeck")}`
                  : modeLabel(pick.mode, t)
              }
              onBack={() => go("home")}
              onPlay={(deck) =>
                void startMatch(
                  deck,
                  activeSlot(progress),
                  pick.daily,
                  pick.mode
                )
              }
            />
          )}
          {screen === "match" && driver && (
            <MatchScreen
              key={matchKey}
              driver={driver}
              title={
                opponent && ranked
                  ? t("rk_title", {
                      name: opponent,
                      league: leagueName(leagueOf(series?.opponentPoints ?? 0), t),
                    })
                  : opponent
                  ? t("sr_title", {
                      name: opponent,
                      n: matchGame + 1,
                      a: seriesWins.me,
                      b: seriesWins.opp,
                    })
                  : dailyMode
                  ? t("daily_vs", { theme: themeLabel(challenge.theme, t) })
                  : matchMode.kind !== "classic"
                  ? modeLabel(matchMode, t)
                  : undefined
              }
              opponent={opponent ?? undefined}
              opponentDev={!!opponent && opponentDev}
              opponentTag={opponent ? opponentTag : null}
              synced={!!opponent}
              endExtra={seriesExtra}
              endButton={
                series && series.status === "playing"
                  ? t("sr_next", { n: series.game + 1 })
                  : undefined
              }
              rewards={rewards}
              adBonus={
                rewards && rewards.credits > 0 && account.online && adsAvailable()
                  ? {
                      mult: ranked ? MATCH_BONUS_MULT.ranked : MATCH_BONUS_MULT.training,
                      busy: adBusy,
                      got: bonusGot,
                      onWatch: () => void watchMatchAd(),
                    }
                  : undefined
              }
              boosts={progress.boosts}
              packProgress={progress.winsTowardPack}
              hint={progress.wins + progress.losses + progress.draws < 5}
              me={account.profile?.nickname}
              onRematch={lastStart.current && !opponent ? rematch : undefined}
              onFinish={finishMatch}
              onQuit={quitMatch}
            />
          )}
          {screen === "collection" && (
            <CollectionScreen
              progress={progress}
              today={today}
              onShop={() => go("packs")}
              onUseJolly={applyJolly}
            />
          )}
          {screen === "ranked" && (
            <RankedScreen
              progress={progress}
              online={account.online}
              busy={starting || !!queue}
              onPlay={startRanked}
              onlineNow={account.online ? onlineNow : null}
              profile={account.profile}
              username={account.username}
              rank={account.rank}
              dev={account.dev}
              tag={account.tag}
              onRank={account.setRank}
              onProfile={() => setProfileEditor({ mode: "create" })}
              tabs={socialTabs}
            />
          )}
          {screen === "friend" && (
            <FriendScreen
              account={account}
              progress={progress}
              lobby={lobby}
              onCreate={createPvp}
              onJoin={joinPvp}
              onEditDecks={() => go("builder")}
              onStart={(res) => startPvp(res, lobby?.opponent)}
              onCancel={cancelLobby}
              onProfile={() => setProfileEditor({ mode: "create" })}
              tabs={socialTabs}
              today={today}
              call={server}
            />
          )}
          {screen === "market" && (
            <MarketScreen
              account={account}
              progress={progress}
              today={today}
              tabs={socialTabs}
              call={server}
              onProfile={() => setProfileEditor({ mode: "create" })}
            />
          )}
          {screen === "packs" && (
            <PacksScreen
              progress={progress}
              today={today}
              onOpen={open}
              onUseJolly={applyJolly}
              onBuyPack={buyOnePack}
              onBuyCard={buyStoreCard}
              onBuyJolly={buyRaceJolly}
              focusJolly={shopJolly}
              onFocused={() => setShopJolly(false)}
              onClaimLogin={claimLoginReward}
              ads={account.online && adsAvailable() ? { busy: adBusy, onWatch: () => void watchAd() } : undefined}
            />
          )}
        </Suspense>
      </main>

      {!inMatch && (
        <nav className="tabbar">
          <button
            className={tab === "collection" ? "on" : ""}
            onClick={() => go("collection")}
          >
            <Layers size={22} />
            <span>{t("nav_collection")}</span>
          </button>
          <button
            className={tab === "builder" ? "on" : ""}
            onClick={() => go("builder")}
          >
            <SquareStack size={22} />
            <span>{t("nav_decks")}</span>
          </button>
          <button
            className={tab === "home" ? "on" : ""}
            onClick={() => go("home")}
          >
            <Swords size={22} />
            <span>{t("nav_play")}</span>
          </button>
          <button
            className={tab === "ranked" ? "on" : ""}
            onClick={() => go("ranked")}
          >
            <Trophy size={22} />
            <span>{t("nav_ranked")}</span>
          </button>
          <button
            className={tab === "packs" ? "on" : ""}
            onClick={() => go("packs")}
          >
            <span className="tab-icon">
              <Gift size={22} />
              {progress.packs + (loginStatus(progress, today).claimed ? 0 : 1) > 0 && (
                <span className="badge">{progress.packs + (loginStatus(progress, today).claimed ? 0 : 1)}</span>
              )}
            </span>
            <span>{t("nav_packs")}</span>
          </button>
        </nav>
      )}

      {settings && (
        <Suspense fallback={null}>
          <SettingsSheet
            theme={theme.pref}
            onTheme={theme.setPref}
            seasons={season.on}
            onSeasons={season.setOn}
            account={account}
            onProfile={() => {
              setSettings(false);
              setProfileEditor({ mode: account.profile ? "edit" : "create" });
            }}
            onLogout={logout}
            onIntro={() => {
              setSettings(false);
              setIntro(true);
            }}
            onReset={reset}
            onDeleteAccount={deleteAccount}
            onClose={() => setSettings(false)}
          />
        </Suspense>
      )}
      {intro && (
        <Onboarding
          onClose={(tour) => {
            setIntro(false);
            if (tour) setTourStep(0);
          }}
        />
      )}
      {showShout && !inMatch && !queue && account.tag && <ShoutPopup tag={account.tag} name={account.profile?.nickname ?? null} onClose={closeShout} />}
      {showNews && !inMatch && !queue && (
        <NewsPopup onClose={closeNews} onRanked={() => go("ranked")} />
      )}
      {tourStep !== null && (
        <AppTour step={tourStep} onNext={() => setTourStep(tourStep + 1)} onClose={() => setTourStep(null)} />
      )}
      {queue && screen !== "match" && (
        <RankedQueue queue={queue} progress={progress} onCancel={cancelQueue} />
      )}
      {/* profilo: alla prima apertura (dopo il tutorial) o dalle impostazioni */}
      {!intro && profileEditor && (
        <ProfileEditor
          mode={profileEditor.mode}
          initial={account.profile}
          onCreate={account.createProfile}
          onLogin={account.login}
          onSave={account.updateProfile}
          onLater={
            profileEditor.auto
              ? () => {
                  account.later();
                  setProfileEditor(null);
                }
              : undefined
          }
          onClose={() => setProfileEditor(null)}
        />
      )}
      {/* invito di un amico: tendina in alto che resta finché non rispondi */}
      {invite && screen !== "match" && (
        <div className="invite-drop" role="alertdialog" aria-live="assertive">
          <div className="invite-text">
            <b>
              🏁 {t("fr_invited", { name: invite.from ?? t("fr_opponent") })}
            </b>
            <small>{t("fr_invitedDesc")}</small>
          </div>
          <div className="invite-actions">
            <button className="btn ghost" onClick={declineInvite}>
              {t("fr_decline")}
            </button>
            <button
              className="btn primary"
              onClick={acceptInvite}
              disabled={starting}
            >
              {t("fr_accept")}
            </button>
          </div>
        </div>
      )}
      <ConfirmHost />
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
