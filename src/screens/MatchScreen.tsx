import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import { coin, seasonNow } from '../lib/season';
import type { Card, StatKey } from '../types';
import { Flag, RotateCcw, Share2 } from 'lucide-react';
import { CARD_BY_ID, STATS, STAT_BY_KEY, formatStat, statLabel, statShort } from '../game/cards';
import { useI18n, type TKey } from '../lib/i18n';
import { errorMessage } from '../lib/api';
import { JOLLY_KINDS, ROUNDS, TURN_SECONDS, bestStat, type JollyKind, type Side } from '../game/engine';
import type { MatchDriver, MatchRewards, MatchView } from '../game/match';
import { FIRST_WIN_CREDITS, WINS_PER_PACK } from '../game/collection';
import { DAILY_REWARD_CREDITS } from '../game/daily';
import { CardBack, CardView } from '../components/CardView';
import { askConfirm } from '../components/ConfirmDialog';
import { DevTag, PlayerTag } from '../components/Ranked';
import type { PlayerTagId } from '../server/types';
import { haptic, reducedMotion, sfx } from '../lib/feedback';

// tempo della carta CPU che si gira prima di mostrare il risultato del round
const REVEAL_MS = 650;
// sfida tra amici: il risultato del round resta a schermo questo tempo (contato dalla mossa, uguale per i due telefoni)
const PVP_REVEAL_MS = 3000; // come in server/pvp.ts
const CPU_THINK_MS = 900;
const CPU_ANNOUNCE_MS = 1300;
// modalità Strategica: secondi per scegliere la carta, poi resta quella selezionata
const CARD_SECONDS = 10;
// coriandoli della vittoria, con i colori della festa
const SEASON_CONFETTI = {
  none: ['#e10600', '#ffffff', '#e8b931', '#2fbf71'],
  halloween: ['#ff7a00', '#b45cff', '#1a1a1a', '#ffd23f'],
  winter: ['#ffffff', '#7fd0ff', '#2f8fe0', '#d6ecff'],
  christmas: ['#d42426', '#1f9d55', '#f2c14e', '#ffffff'],
  easter: ['#ff9ecf', '#ffe066', '#9be7a0', '#a7c7ff'],
};

interface Props {
  driver: MatchDriver; // chi arbitra: il telefono (ospite) o il server
  title?: string;
  opponent?: string; // sfida tra amici: nome dell'avversario al posto di "CPU"
  opponentDev?: boolean; // l'avversario è lo sviluppatore del gioco
  opponentTag?: PlayerTagId | null;
  synced?: boolean; // sfida tra amici: dopo ogni mossa si passa da soli alla carta successiva, insieme all'avversario
  endExtra?: ReactNode; // a fine partita (es. punteggio della serie al meglio di 3)
  endButton?: string; // testo del pulsante a fine partita (es. "Partita 2")
  rewards?: MatchRewards | null; // premi della partita appena finita
  // video a fine gara che moltiplica le monete (solo nell'app, con gli annunci attivi)
  adBonus?: { mult: number; busy: boolean; got: number | null; onWatch: () => void };
  boosts?: Partial<Record<JollyKind, number>>; // jolly di gara che hai (modalità Strategica)
  packProgress?: number; // vittorie verso il prossimo pacchetto (dopo questa partita)
  hint?: boolean; // prime partite: spiega barre e frecce delle metriche
  me?: string; // nickname del giocatore, per l'immagine della vittoria da condividere
  onRematch?: () => void; // rivincita (solo contro la CPU)
  onFinish: () => void;
  onQuit: () => void;
}

interface Round {
  stat: StatKey;
  chooser: Side;
  playerCard: Card;
  cpuCard: Card;
  winner: Side | 'tie';
  jolly?: JollyKind;
  neutralized?: boolean;
  cpuJolly?: JollyKind; // gare online: jolly dell'avversario
  cpuNeutralized?: boolean;
}

const cardOf = (id: string) => CARD_BY_ID.get(id)!;

export function MatchScreen({
  driver,
  title,
  opponent,
  opponentDev,
  opponentTag,
  synced,
  endExtra,
  endButton,
  rewards,
  adBonus,
  boosts,
  packProgress,
  hint,
  me,
  onRematch,
  onFinish,
  onQuit,
}: Props) {
  const { t: tr } = useI18n();
  // contro un amico i testi "CPU" diventano il suo nome
  const VS_FRIEND: Partial<Record<TKey, TKey>> = {
    m_lose: 'pv_lose',
    m_choseCpu: 'pv_chose',
    m_pointCpu: 'pv_point',
    m_cpuPicks: 'pv_picks',
    m_cpuThinking: 'pv_thinking',
    m_cpuCard: 'pv_card',
    m_quitConfirm: 'pv_quitConfirm',
    m_timeUp: 'pv_timeUp',
    m_oppTimeUp: 'pv_oppTimeUp',
    m_handFollow: 'pv_handFollow',
  };
  const t = (key: TKey, params: Record<string, string | number> = {}) => {
    if (!opponent) return tr(key, params);
    if (key === 'm_cpu' || key === 'm_byCpu') return opponent;
    return tr(VS_FRIEND[key] ?? key, { ...params, name: opponent });
  };
  const [view, setView] = useState<MatchView>(driver.start);
  const [showResult, setShowResult] = useState(false); // round appena giocato, in attesa di "avanti"
  const [cpuPick, setCpuPick] = useState<StatKey | null>(null);
  const [settled, setSettled] = useState(true); // false mentre la carta CPU si sta girando
  const [busy, setBusy] = useState(false); // round in corso (in attesa dell'arbitro)
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<MatchView | null>(null); // round della CPU già giocato, mostrato dopo l'annuncio
  const advanceAt = useRef(0); // sfida tra amici: quando passare alla carta successiva
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true; // anche quando React rimonta il componente (in sviluppo lo fa due volte)
    return () => {
      alive.current = false;
    };
  }, []);

  const history: Round[] = useMemo(
    () => view.history.map((h) => ({ ...h, playerCard: cardOf(h.player), cpuCard: cardOf(h.cpu) })),
    [view.history],
  );
  const last = history[history.length - 1];
  const outcome = view.outcome;
  const finished = outcome && !showResult;
  const choosing = !outcome && !showResult;
  const free = STATS.map((s) => s.key).filter((k) => !view.usedStats.includes(k));
  // modalità Strategica: scegli una carta della mano (e, se vuoi, un jolly di gara per questo round)
  const hand = view.hand?.length ? view.hand : null;
  const [sel, setSel] = useState(0);
  const [armed, setArmed] = useState<JollyKind | null>(null);
  const [cardLocked, setCardLocked] = useState(false);
  const [cardLeft, setCardLeft] = useState(CARD_SECONDS);
  useEffect(() => {
    setSel(0);
    setArmed(null);
    setCardLocked(false);
  }, [view.round]);
  const selected = hand ? Math.min(sel, hand.length - 1) : 0;
  const current = hand ? cardOf(hand[selected]) : view.current ? cardOf(view.current) : null;
  const move = () => (hand ? { card: selected, ...(armed ? { jolly: armed } : {}) } : undefined);
  const jollyChoices = hand && !view.jollyUsed ? JOLLY_KINDS.filter((k) => (boosts?.[k] ?? 0) > 0) : [];

  function show(next: MatchView) {
    // nessun round nuovo (es. l'avversario ha abbandonato): si aggiorna e basta
    if (next.history.length <= view.history.length) {
      setView(next);
      return;
    }
    setView(next);
    setCpuPick(null);
    // il server dice da quanto è stata fatta la mossa: così i due telefoni cambiano carta insieme
    advanceAt.current = Date.now() + Math.max(REVEAL_MS + 600, PVP_REVEAL_MS - (next.sinceMove ?? 0));
    setShowResult(true);
    setSettled(false);
    sfx('flip');
  }

  function fail(e: unknown) {
    if (!alive.current) return;
    setBusy(false);
    setCpuPick(null);
    setError(errorMessage(e));
    haptic('error');
  }

  // Turno della CPU: "pensa" (intanto l'arbitro gioca il round), annuncia la metrica, poi la mostra.
  // Nella modalità Strategica prima scegli la tua carta (vedi `follow`), poi la CPU annuncia.
  useEffect(() => {
    if (!choosing || view.chooser !== 'cpu' || busy || error || hand) return;
    cpuTurn();
  }, [choosing, view, busy, error]); // eslint-disable-line react-hooks/exhaustive-deps

  function follow() {
    if (busy || view.chooser !== 'cpu' || !hand) return;
    sfx('select');
    haptic('light');
    setError(null);
    cpuTurn(move());
  }

  function cpuTurn(m?: ReturnType<typeof move>) {
    setBusy(true);
    const started = Date.now();
    driver.play(undefined, m).then((next) => {
      if (!alive.current) return;
      // contro un amico la mossa è già avvenuta: si mostra subito, senza far "pensare" l'avversario
      if (next.history.length <= view.history.length || synced) {
        setBusy(false);
        show(next);
        return;
      }
      setTimeout(() => {
        if (!alive.current) return;
        pending.current = next;
        setCpuPick(next.history[next.history.length - 1].stat);
        sfx('tap');
        haptic('light');
      }, Math.max(0, CPU_THINK_MS - (Date.now() - started)));
    }, fail);
  }

  useEffect(() => {
    if (!cpuPick || !pending.current) return;
    const tm = setTimeout(() => {
      const next = pending.current!;
      pending.current = null;
      setBusy(false);
      show(next);
    }, CPU_ANNOUNCE_MS);
    return () => clearTimeout(tm);
  }, [cpuPick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Modalità Strategica: 10 secondi per scegliere la carta; poi resta quella selezionata.
  // Se tocca alla CPU scegliere la metrica, la carta si gioca da sola; con una carta sola in mano non c'è niente da scegliere.
  const locked = !!hand && (cardLocked || hand.length === 1);
  const cardPhase = !!hand && choosing && !busy && !cpuPick && !locked && !error;
  useEffect(() => {
    if (!cardPhase) return;
    const start = Date.now();
    setCardLeft(CARD_SECONDS);
    const id = setInterval(() => {
      const l = CARD_SECONDS - Math.floor((Date.now() - start) / 1000);
      setCardLeft(Math.max(0, l));
      if (l <= 0) {
        clearInterval(id);
        setCardLocked(true);
        haptic('light');
      }
    }, 250);
    return () => clearInterval(id);
  }, [cardPhase, view.round]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (locked && choosing && view.chooser === 'cpu' && !busy && !cpuPick && !error) follow();
  }, [locked, choosing, view.chooser, busy, cpuPick, error]); // eslint-disable-line react-hooks/exhaustive-deps

  // 30 secondi per scegliere: allo scadere la scelta passa all'avversario
  const myTurn = choosing && view.chooser === 'player' && !busy && !!current;
  const [left, setLeft] = useState(TURN_SECONDS);
  const passRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!myTurn) return;
    const start = Date.now();
    setLeft(TURN_SECONDS);
    const id = setInterval(() => {
      const l = TURN_SECONDS - Math.floor((Date.now() - start) / 1000);
      setLeft(Math.max(0, l));
      if (l <= 0) {
        clearInterval(id);
        passRef.current();
      }
    }, 250);
    return () => clearInterval(id);
  }, [myTurn, view.round]); // eslint-disable-line react-hooks/exhaustive-deps

  // contro un amico non si preme «Prossimo round»: si passa da soli alla carta successiva, insieme all'avversario
  useEffect(() => {
    if (!synced || !showResult || !settled) return;
    const tm = setTimeout(() => setShowResult(false), Math.max(0, advanceAt.current - Date.now()));
    return () => clearTimeout(tm);
  }, [synced, showResult, settled]);

  passRef.current = passTurn;
  function passTurn() {
    if (busy || view.chooser !== 'player') return;
    // gara online Strategica: allo scadere si gioca la carta selezionata con la sua metrica migliore
    if (hand && synced && current) {
      pick(bestStat(current, free));
      return;
    }
    haptic('error');
    setError(null);
    setBusy(true);
    driver.pass().then((next) => {
      if (!alive.current) return;
      setBusy(false);
      show(next);
    }, fail);
  }

  // immagine della vittoria (stile Wordle) da condividere su WhatsApp, Instagram…
  async function shareResult() {
    const { resultCard, shareImage, ROUND_EMOJI, isIos } = await import('../lib/shareCard');
    const surname = (c: Card) => c.driver.name.split(' ').slice(1).join(' ') || c.driver.name;
    const a = view.score.player;
    const b = view.score.cpu;
    const cups = rewards?.ranked && rewards.ranked.delta > 0 ? tr('rk_cupsN', { n: `+${rewards.ranked.delta}` }) : undefined;
    const blob = await resultCard({
      title: tr('sh_win'),
      subtitle: title,
      me: me || tr('m_you'),
      opp: t('m_cpu'),
      score: { me: a, opp: b },
      rounds: history.map((h) => {
        const def = STAT_BY_KEY[h.stat];
        return {
          stat: statLabel(h.stat),
          winner: h.winner,
          me: { name: surname(h.playerCard), value: formatStat(def, h.playerCard.stats[h.stat]) },
          opp: { name: surname(h.cpuCard), value: formatStat(def, h.cpuCard.stats[h.stat]) },
        };
      }),
      extra: cups,
      texts: { challenge: tr('rk_cardChallenge'), free: tr('rk_cardFree') },
    });
    const grid = history.map((h) => ROUND_EMOJI[h.winner]).join('');
    await shareImage(blob, `${tr('sh_text', { a, b })}${title ? `\n${title}` : ''}\n${grid}`);
  }

  function pick(stat: StatKey) {
    if (busy || view.chooser !== 'player') return;
    sfx('select');
    haptic('light');
    setError(null);
    setBusy(true);
    driver.play(stat, move()).then((next) => {
      if (!alive.current) return;
      setBusy(false);
      show(next);
    }, fail);
  }

  // Dopo che la carta CPU si è girata: esito del round con suono e vibrazione.
  useEffect(() => {
    if (settled || !last) return;
    const tm = setTimeout(() => {
      setSettled(true);
      if (last.winner === 'player') {
        sfx('roundWin');
        haptic('success');
      } else if (last.winner === 'cpu') {
        sfx('roundLose');
        haptic('error');
      } else {
        sfx('roundTie');
        haptic('warning');
      }
    }, REVEAL_MS);
    return () => clearTimeout(tm);
  }, [settled, last]);

  // Fine partita: fanfara (e coriandoli se hai vinto) o musichetta della sconfitta.
  useEffect(() => {
    if (!finished) return;
    if (outcome === 'player') {
      sfx('victory');
      haptic('heavy');
      // niente coriandoli nell'app Android: la tela a tutto schermo faceva sparire per un istante la pagina
      if (!reducedMotion() && !Capacitor.isNativePlatform())
        void import('canvas-confetti').then(({ default: confetti }) => {
          const colors = SEASON_CONFETTI[seasonNow() ?? 'none'];
          confetti({ particleCount: 120, spread: 80, origin: { y: 0.35 }, colors, disableForReducedMotion: true });
          setTimeout(() => confetti({ particleCount: 60, angle: 60, spread: 60, origin: { x: 0, y: 0.6 }, colors }), 250);
          setTimeout(() => confetti({ particleCount: 60, angle: 120, spread: 60, origin: { x: 1, y: 0.6 }, colors }), 400);
        });
    } else if (outcome === 'cpu') {
      sfx('defeat');
      haptic('error');
    } else sfx('roundTie');
  }, [finished, outcome]);

  // mentre la carta CPU si gira il punteggio non è ancora aggiornato, per non rovinare la sorpresa
  const shown = {
    player: view.score.player - (!settled && last?.winner === 'player' ? 1 : 0),
    cpu: view.score.cpu - (!settled && last?.winner === 'cpu' ? 1 : 0),
  };
  const quit = async () => {
    if (!(await askConfirm(t('m_quitConfirm'), { danger: true, confirmLabel: t('m_quit') }))) return;
    driver.quit();
    onQuit();
  };

  return (
    <div className={`screen match ${hand && choosing ? 'has-hand' : ''}`}>
      {title && <div className="match-title">{title}</div>}
      <div className={`scoreboard ${shown.player > shown.cpu ? 'lead-player' : shown.cpu > shown.player ? 'lead-cpu' : ''}`}>
        <div className="side you">
          <small>{t('m_you')}</small>
          <b key={`p${shown.player}`} className={shown.player ? 'bump' : ''}>
            {shown.player}
          </b>
        </div>
        <div className="round">
          {finished ? t('m_end') : t('m_round', { a: Math.min(view.round + (showResult ? 0 : 1), ROUNDS), b: ROUNDS })}
          <div className="round-dots">
            {Array.from({ length: ROUNDS }, (_, i) => {
              const h = history[i];
              const shown = h && (settled || i < history.length - 1);
              return <span key={i} className={`rd ${shown ? `rd-${h.winner}` : ''}`} title={h ? statLabel(h.stat) : ''} />;
            })}
          </div>
        </div>
        <div className="side cpu">
          <small>
            {t('m_cpu')} {opponentDev && <DevTag />} {opponentTag && <PlayerTag tag={opponentTag} />}
          </small>
          <b key={`c${shown.cpu}`} className={shown.cpu ? 'bump' : ''}>
            {shown.cpu}
          </b>
        </div>
      </div>

      {!finished && (
        <div className="stat-chips">
          {STATS.map((s) => {
            const h = history.find((x) => x.stat === s.key);
            return (
              <span key={s.key} className={`stat-chip ${h ? `used rd-${h.winner}` : ''}`} title={statLabel(s.key)}>
                {statShort(s.key)}
              </span>
            );
          })}
        </div>
      )}

      {finished ? (
        <div className="match-over">
          <div className={`over-hero over-hero-${outcome}`}>
            <span className="over-icon" aria-hidden>
              {outcome === 'player' ? '🏆' : outcome === 'cpu' ? '🏁' : '🤝'}
            </span>
            <h2 className={`over-${outcome}`}>{outcome === 'player' ? t('m_win') : outcome === 'cpu' ? t('m_lose') : t('m_draw')}</h2>
            <div className="over-score">
              <span>
                <small>{t('m_you')}</small>
                <b className="you">{view.score.player}</b>
              </span>
              <i>–</i>
              <span>
                <small>{t('m_cpu')}</small>
                <b className="cpu">{view.score.cpu}</b>
              </span>
            </div>
          </div>
          {view.opponentLeft && <p className="muted">{t('pv_left')}</p>}
          <ol className="recap">
            {history.map((h, i) => {
              const def = STAT_BY_KEY[h.stat];
              return (
                <li key={i} className={`rd-${h.winner}`} style={{ animationDelay: `${0.25 + i * 0.07}s` }}>
                  <span className="rc-n">{i + 1}</span>
                  <span className="rc-stat">{statLabel(h.stat)}</span>
                  <span className="rc-vals">
                    <b className={h.winner === 'player' ? 'w' : ''}>
                      <small>{h.playerCard.driver.abbreviation}</small> {formatStat(def, h.playerCard.stats[h.stat])}
                    </b>
                    <b className={h.winner === 'cpu' ? 'w' : ''}>
                      {formatStat(def, h.cpuCard.stats[h.stat])} <small>{h.cpuCard.driver.abbreviation}</small>
                    </b>
                  </span>
                </li>
              );
            })}
          </ol>
          {endExtra}
          {rewards && (
            <div className="over-rewards">
              <div className="over-chips">
                {rewards.invite && (
                  <span className="reward-pill reward-invite">
                    🎁 {tr('nw_eventGot', { c: rewards.invite.credits, p: rewards.invite.packs })}
                  </span>
                )}
                {rewards.credits - (rewards.firstWin ? FIRST_WIN_CREDITS : 0) > 0 && (
                  <span className="reward-pill">{coin()} +{rewards.credits - (rewards.firstWin ? FIRST_WIN_CREDITS : 0)}</span>
                )}
                {adBonus &&
                  (adBonus.got === null ? (
                    <button
                      className="reward-pill reward-ad"
                      disabled={adBonus.busy}
                      onClick={adBonus.onWatch}
                      aria-label={tr('m_adBonus', { n: adBonus.mult })}
                    >
                      <span className="ra-play">▶</span> {tr('m_adBonusShort', { n: adBonus.mult })}
                    </button>
                  ) : (
                    <span className="reward-pill gold">
                      ▶ ×{adBonus.mult} {coin()} +{adBonus.got}
                    </span>
                  ))}
                {rewards.firstWin && (
                  <span className="reward-pill gold">
                    {tr('m_firstWin')} {coin()} +{FIRST_WIN_CREDITS}
                  </span>
                )}
                {rewards.dailyWon && (
                  <span className="reward-pill gold">
                    {tr('daily_title')} 🎁 +1 · {coin()} +{DAILY_REWARD_CREDITS}
                  </span>
                )}
              </div>
              {!opponent &&
                (rewards.packEarned ? (
                  <b className="over-pack">{tr('m_packEarned')}</b>
                ) : (
                  packProgress !== undefined && (
                    <div className="over-pack">
                      <small>{tr('m_packProgress', { a: packProgress, b: WINS_PER_PACK })}</small>
                      <div className="bar small">
                        <div style={{ width: `${(packProgress / WINS_PER_PACK) * 100}%` }} />
                      </div>
                    </div>
                  )
                ))}
            </div>
          )}
          {outcome === 'player' && <ShareResultButton onShare={shareResult} />}
          <div className={`over-actions ${onRematch ? 'two' : ''}`}>
            {onRematch && (
              <button className="btn primary big" onClick={onRematch}>
                <RotateCcw size={18} /> {tr('m_rematch')}
              </button>
            )}
            <button className={`btn big ${onRematch ? '' : 'primary block'}`} onClick={onFinish}>
              {endButton ?? t('continue')}
            </button>
          </div>
        </div>
      ) : showResult && last ? (
        <>
          {settled ? (
            <div className={`banner banner-${last.winner} pop`}>
              {statLabel(last.stat)}:{' '}
              {last.winner === 'player' ? t('m_pointYou') : last.winner === 'cpu' ? t('m_pointCpu') : t('m_tie')}
              {last.jolly && (
                <span className={`rj-used rj-${last.jolly}`}>
                  {last.jolly === 'drs' ? tr('rj_drsUsed') : last.neutralized ? tr('rj_scUsed') : tr('rj_scSpare')}
                </span>
              )}
              {last.cpuJolly && (
                <span className={`rj-used rj-${last.cpuJolly} opp`}>
                  {t(last.cpuJolly === 'drs' ? 'pv_oppDrs' : last.cpuNeutralized ? 'pv_oppSc' : 'pv_oppScSpare')}
                </span>
              )}
            </div>
          ) : (
            <div className="banner">{statLabel(last.stat)}…</div>
          )}
          <div className={`duel-stack revealed ${settled ? `clash-${last.winner}` : ''}`}>
            <div className="duel-me">
              <CardView
                card={last.playerCard}
                highlight={last.stat}
                result={settled ? (last.winner === 'player' ? 'win' : last.winner === 'cpu' ? 'lose' : 'tie') : undefined}
              />
            </div>
            <span className="vs-badge" aria-hidden>
              VS
            </span>
            {settled && last.winner !== 'tie' && (
              <span className={`plus-one plus-${last.winner}`} aria-hidden>
                +1
              </span>
            )}
            <div className="duel-opp flip-reveal" key={`cpu-${view.round}`}>
              <CardView
                card={last.cpuCard}
                highlight={last.stat}
                result={settled ? (last.winner === 'cpu' ? 'win' : last.winner === 'player' ? 'lose' : 'tie') : undefined}
              />
            </div>
          </div>
        </>
      ) : (
        <>
          {myTurn && (
            <div className={`turn-timer ${left <= 10 ? 'hurry' : ''}`} aria-label={tr('m_timeLeft', { n: left })}>
              <span style={{ width: `${(left / TURN_SECONDS) * 100}%` }} />
              <b>⏱ {left}s</b>
            </div>
          )}
          <div className={`banner ${view.chooser === 'cpu' ? 'banner-cpu-turn' : ''}`}>
            {hand && synced && busy
              ? t('pv_waitMove')
              : hand && view.chooser === 'cpu' && !cpuPick && !busy
              ? t('m_handFollow')
              : hand && view.chooser === 'player' && !view.passed && free.length > 1
              ? t('m_handLead')
              : view.chooser === 'player'
              ? view.passed
                ? t('m_oppTimeUp')
                : free.length === 1
                ? t('m_last', { stat: statLabel(free[0]) })
                : view.round === 0
                  ? t('m_first')
                  : t('m_yourTurn')
              : cpuPick
                ? t('m_cpuPicks', { stat: statLabel(cpuPick) })
                : view.passed
                  ? t('m_timeUp')
                  : t('m_cpuThinking')}
          </div>
          {hint && view.chooser === 'player' && <p className="match-hint">{tr('m_hint')}</p>}
          {error && (
            <div className="match-error">
              <span>{error}</span>
              {view.chooser === 'cpu' && (
                <button className="btn ghost" onClick={() => setError(null)}>
                  {t('retry')}
                </button>
              )}
            </div>
          )}
          <div className={`duel-stack ${busy && view.chooser === 'player' ? 'waiting' : ''}`}>
            <div className="duel-me deal-in" key={`me-${view.round}`}>
              <CardView
                card={current!}
                onPickStat={view.chooser === 'player' && !busy ? pick : undefined}
                lockedStats={view.usedStats}
                highlight={cpuPick ?? undefined}
              />
            </div>
            <div className="duel-opp deal-in cpu" key={`back-${view.round}`}>
              <CardBack label={t('m_cpuCard', { a: view.round + 1, b: ROUNDS })} />
            </div>
          </div>
          {hand && (
            <div className="hand-bar">
              <div className="hand-row" role="listbox" aria-label={tr('m_hand')}>
                {hand.map((id, i) => (
                  <button
                    key={id}
                    role="option"
                    aria-selected={i === selected}
                    className={`hand-card ${i === selected ? 'on' : ''}`}
                    disabled={busy || !!cpuPick || locked}
                    onClick={() => {
                      sfx('tap');
                      setSel(i);
                    }}
                  >
                    <CardView card={cardOf(id)} size="sm" />
                  </button>
                ))}
              </div>
              {hand.length > 1 && !busy && !cpuPick && (
                <div className={`card-timer ${cardLocked ? 'locked' : cardLeft <= 3 ? 'hurry' : ''}`}>
                  {cardLocked ? tr('m_cardLocked') : tr('m_cardTimer', { n: cardLeft })}
                </div>
              )}
              {jollyChoices.length > 0 && (
                <div className="rj-arm">
                  {jollyChoices.map((k) => (
                    <button
                      key={k}
                      className={`rj-chip rj-${k} ${armed === k ? 'on' : ''}`}
                      disabled={busy || !!cpuPick}
                      aria-pressed={armed === k}
                      onClick={() => {
                        sfx('tap');
                        setArmed(armed === k ? null : k);
                      }}
                    >
                      <b>{k === 'drs' ? 'DRS' : 'SC'}</b> ×{boosts?.[k]}
                    </button>
                  ))}
                  <small>{armed ? tr(armed === 'drs' ? 'rj_drs_desc' : 'rj_sc_desc') : tr('rj_armHint')}</small>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* in basso: Abbandona e, dopo il round, «Prossimo round» sulla stessa riga (così non si scorre) */}
      {!finished && (
        <div className="match-actions">
          <button className="btn ghost quit-btn" onClick={quit}>
            <Flag size={16} /> {t('m_quit')}
          </button>
          {hand && choosing && view.chooser === 'cpu' && !busy && !cpuPick && (
            <button className="btn primary next-btn" onClick={follow}>
              {tr('m_playCard')}
            </button>
          )}
          {showResult && last && !synced && (
            <button
              className="btn primary next-btn"
              disabled={!settled}
              onClick={() => {
                sfx('tap');
                setShowResult(false);
              }}
            >
              {outcome ? t('m_final') : t('m_next')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ShareResultButton({ onShare }: { onShare: () => Promise<void> }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  async function share() {
    if (busy) return;
    setBusy(true);
    try {
      await onShare();
    } catch {
      /* immagine non creata o condivisione annullata */
    } finally {
      setBusy(false);
    }
  }
  return (
    <button className="btn ghost block over-share" onClick={() => void share()} disabled={busy}>
      <Share2 size={18} /> {busy ? '…' : t('sh_button')}
    </button>
  );
}
