import { useEffect, useState } from 'react';
import { GraduationCap, X } from 'lucide-react';
import type { Card, StatKey } from '../types';
import { CARD_BY_ID, PLAYABLE_CARDS, STATS, STAT_BY_KEY, formatStat, statHint, statLabel, statShort } from '../game/cards';
import { DRS_BOOST, JOLLY_KINDS, ROUNDS, cpuChooseStat, matchOutcome, playRound, type JollyKind, type MatchState } from '../game/engine';
import { WINS_PER_PACK } from '../game/collection';
import { useI18n, type TKey } from '../lib/i18n';
import { haptic, sfx } from '../lib/feedback';
import { CardBack, CardView } from './CardView';
import { LangPicker } from './LangPicker';

export const ONBOARDING_KEY = 'f1-card-battle:onboarded-v1';

export const onboardingDone = () => {
  try {
    return !!localStorage.getItem(ONBOARDING_KEY);
  } catch {
    return true;
  }
};

// Due partite guidate, con card fisse scelte perché ogni round insegni qualcosa.
// Ogni round dice quale metrica toccare (e quale jolly attivare); dove non c'è, sceglie la CPU.
interface Step {
  stat?: StatKey; // metrica da toccare (assente = sceglie la CPU)
  jolly?: JollyKind; // jolly da attivare prima della metrica
  say?: TKey; // spiegazione del round
}
interface Lesson {
  badge: TKey;
  player: string[];
  cpu: string[];
  steps: Step[];
}
const LESSONS: Lesson[] = [
  // 1) le metriche: Senna batte Lauda nei punti a gara; il Leclerc esordiente perde sulla griglia (vince il più basso),
  //    poi sceglie la CPU con la sua metrica migliore, ma Alonso la batte comunque
  {
    badge: 'tu_badge1',
    player: ['ayrton-senna__mclaren', 'charles-leclerc__sauber', 'fernando-alonso__ferrari'],
    cpu: ['niki-lauda__brabham', 'sebastian-vettel__red-bull', 'mick-schumacher__haas'],
    steps: [{ stat: 'puntiGara', say: 'tu_l1r1' }, { stat: 'grigliaMedia', say: 'tu_l1r2' }, {}],
  },
  // 2) i jolly: Hamilton perde di 0,1 punti a gara contro Schumacher, ma con il DRS vince; Norris perde contro
  //    Verstappen, ma la Safety Car neutralizza il round; poi sceglie la CPU e Schumacher (Benetton) vince
  {
    badge: 'tu_badge2',
    player: ['lewis-hamilton__mercedes', 'lando-norris__mclaren', 'michael-schumacher__benetton'],
    cpu: ['michael-schumacher__ferrari', 'max-verstappen__red-bull', 'nelson-piquet__mclaren'],
    steps: [
      { stat: 'puntiGara', jolly: 'drs', say: 'tu_l2r1' },
      { stat: 'percCompagno', jolly: 'sc', say: 'tu_l2r2' },
      {},
    ],
  },
];

function practiceDeck(ids: string[], offset: number): Card[] {
  const cards = ids.map((id) => CARD_BY_ID.get(id)).filter((c): c is Card => !!c);
  return cards.length === ids.length ? cards : PLAYABLE_CARDS.slice(offset, offset + ids.length);
}

const newLesson = (l: Lesson): MatchState => ({
  player: practiceDeck(l.player, 0),
  cpu: practiceDeck(l.cpu, 3),
  round: 0,
  chooser: 'player',
  usedStats: [],
  score: { player: 0, cpu: 0 },
  history: [],
});

const CPU_THINK_MS = 900;
const CPU_ANNOUNCE_MS = 1300;
const ALL_STATS = STATS.map((s) => s.key);

type Phase = 'intro' | 'play' | 'result' | 'end' | 'stats' | 'jolly' | 'outro';

// Tutorial del primo avvio (riapribile dalle impostazioni): due partite guidate contro la CPU, la prima sulle
// metriche e la seconda sui jolly, con un "coach" che spiega ogni passo. Alla fine (tour = true) parte il giro
// guidato dell'app.
export function Onboarding({ onClose }: { onClose: (tour: boolean) => void }) {
  const { t } = useI18n();
  const [lesson, setLesson] = useState(0);
  const L = LESSONS[lesson];
  const [phase, setPhase] = useState<Phase>('intro');
  const [match, setMatch] = useState(() => newLesson(LESSONS[0]));
  const [cpuPick, setCpuPick] = useState<StatKey | null>(null);
  const [armed, setArmed] = useState<JollyKind | null>(null);

  const dismiss = (tour = false) => {
    try {
      localStorage.setItem(ONBOARDING_KEY, '1');
    } catch {
      /* ignora */
    }
    onClose(tour);
  };

  function play(stat: StatKey) {
    // nel tutorial il jolly si può usare a ogni round (in partita è uno solo)
    const next = { ...playRound({ ...match, jollyUsed: false }, stat, armed ?? undefined), jollyUsed: false };
    const won = next.history[next.history.length - 1].winner;
    sfx(won === 'player' ? 'roundWin' : won === 'cpu' ? 'roundLose' : 'roundTie');
    haptic(won === 'player' ? 'success' : won === 'cpu' ? 'error' : 'warning');
    setMatch(next);
    setCpuPick(null);
    setArmed(null);
    setPhase('result');
  }

  function startLesson(i: number) {
    setLesson(i);
    setMatch(newLesson(LESSONS[i]));
    setCpuPick(null);
    setArmed(null);
    setPhase('play');
  }

  // turno della CPU: "pensa", annuncia la metrica, poi gioca il round
  const cpuTurn = phase === 'play' && match.chooser === 'cpu';
  useEffect(() => {
    if (!cpuTurn) return;
    if (!cpuPick) {
      const tm = setTimeout(() => {
        setCpuPick(cpuChooseStat(match, Math.random, 0));
        sfx('tap');
      }, CPU_THINK_MS);
      return () => clearTimeout(tm);
    }
    const tm = setTimeout(() => play(cpuPick), CPU_ANNOUNCE_MS);
    return () => clearTimeout(tm);
  }, [cpuTurn, cpuPick]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = L.player.length;
  const last = match.history[match.history.length - 1];
  const outcome = matchOutcome(match);
  const step: Step = L.steps[match.round] ?? {};
  const needJolly = !cpuTurn && !!step.jolly && armed !== step.jolly;
  // metriche bloccate: già usate, e tutte tranne quella da toccare (tutte finché manca il jolly)
  const locked = needJolly ? ALL_STATS : step.stat ? ALL_STATS.filter((k) => k !== step.stat) : match.usedStats;

  function coachText() {
    if (phase === 'play') {
      if (match.chooser === 'cpu') return cpuPick ? t('m_cpuPicks', { stat: statLabel(cpuPick) }) : t('tu_cpuTurn');
      const say = step.say ? t(step.say, { stat: step.stat ? statLabel(step.stat) : '' }) : '';
      const hint = step.stat ? (needJolly ? t(step.jolly === 'drs' ? 'tu_tapDrs' : 'tu_tapSc') : t('tu_tapStat', { stat: statLabel(step.stat) })) : '';
      return [say, hint].filter(Boolean).join(' ');
    }
    if (phase === 'result' && last) {
      const def = STAT_BY_KEY[last.stat];
      const a = last.playerCard.stats[last.stat];
      const params = { stat: statLabel(last.stat), a: formatStat(def, a), b: formatStat(def, last.cpuCard.stats[last.stat]) };
      const w = last.winner === 'player' ? 'Win' : last.winner === 'cpu' ? 'Lose' : 'Tie';
      const parts = [t(`tu_${w.toLowerCase() as 'win' | 'lose' | 'tie'}`, params)];
      if (last.jolly === 'drs') parts[0] = t('tu_drsDone', { ...params, c: formatStat(def, a * (def.lowerWins ? 1 - DRS_BOOST : 1 + DRS_BOOST)) });
      if (last.neutralized) parts[0] = t('tu_scDone', params);
      else if (def.lowerWins) parts.push(t('tu_low'));
      if (!outcome) parts.push(t(last.winner === 'player' ? 'tu_nextWin' : last.winner === 'cpu' ? 'tu_nextLose' : 'tu_nextTie'));
      return parts.join(' ');
    }
    return '';
  }

  const coach = (text: string) => (
    <div className="tu-coach" key={text}>
      <GraduationCap size={22} aria-hidden />
      <p>{text}</p>
    </div>
  );

  const skip = (
    <button className="icon-btn tu-skip" onClick={() => dismiss()} aria-label={t('ob_skip')} title={t('ob_skip')}>
      <X size={20} />
    </button>
  );

  // introduzione, riepilogo delle metriche, jolly e saluto finale: schede con testo
  if (phase === 'intro' || phase === 'stats' || phase === 'jolly' || phase === 'outro') {
    return (
      <div className="overlay tutorial" role="dialog" aria-modal="true">
        <div className="tu-page screen">
          <div className="tu-top">
            {phase === 'intro' ? <LangPicker /> : <span />}
            {skip}
          </div>
          {phase === 'intro' && (
            <>
              <h2 className="tu-title">{t('tu_intro_t')}</h2>
              <p className="tu-text">{t('tu_intro_d')}</p>
              <div className="tu-card">
                <CardView card={newLesson(LESSONS[0]).player[0]} />
              </div>
            </>
          )}
          {phase === 'stats' && (
            <>
              <h2 className="tu-title">{t('tu_stats_t', { n: STATS.length })}</h2>
              <p className="tu-text">{t('tu_stats_d')}</p>
              <ul className="tu-stats">
                {STATS.map((s) => (
                  <li key={s.key}>
                    <b>
                      {statLabel(s.key)}
                      {s.lowerWins && <i className="low"> ↓</i>}
                    </b>
                    <small>{statHint(s.key)}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
          {phase === 'jolly' && (
            <>
              <h2 className="tu-title">{t('tu_jolly_t')}</h2>
              <p className="tu-text">{t('tu_jolly_d')}</p>
              <div className="rj-list">
                {JOLLY_KINDS.map((k) => (
                  <div key={k} className={`rj-item rj-${k}`}>
                    <span className="rj-icon" aria-hidden>
                      {k === 'drs' ? 'DRS' : 'SC'}
                    </span>
                    <div className="rj-text">
                      <b>{t(k === 'drs' ? 'rj_drs' : 'rj_sc')}</b>
                      <small>{t(k === 'drs' ? 'rj_drs_desc' : 'rj_sc_desc')}</small>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          {phase === 'outro' && (
            <>
              <h2 className="tu-title">{t('tu_out_t')}</h2>
              <p className="tu-text">{t('tu_out_d', { w: WINS_PER_PACK })}</p>
            </>
          )}
          <div className="tu-actions">
            {phase === 'intro' && (
              <button className="btn primary block big" onClick={() => startLesson(0)}>
                {t('tu_try1')}
              </button>
            )}
            {phase === 'stats' && (
              <button className="btn primary block big" onClick={() => setPhase('jolly')}>
                {t('ob_next')}
              </button>
            )}
            {phase === 'jolly' && (
              <button className="btn primary block big" onClick={() => startLesson(1)}>
                {t('tu_try2')}
              </button>
            )}
            {phase === 'outro' && (
              <>
                <button className="btn primary block big" onClick={() => dismiss(true)}>
                  {t('tu_tour')}
                </button>
                <button className="btn text block muted" onClick={() => dismiss()}>
                  {t('tu_noTour')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // partita guidata
  const shownRound = Math.min(match.round + (phase === 'result' ? 0 : 1), total);
  return (
    <div className="overlay tutorial" role="dialog" aria-modal="true">
      <div className="tu-page screen match">
        <div className="tu-top">
          <span className="tu-badge">{t(L.badge, { a: lesson + 1, b: LESSONS.length })}</span>
          {skip}
        </div>
        <div className="scoreboard">
          <div className="side you">
            <small>{t('m_you')}</small>
            <b>{match.score.player}</b>
          </div>
          <div className="round">
            {phase === 'end' ? t('m_end') : t('m_round', { a: shownRound, b: total })}
            <div className="round-dots">
              {Array.from({ length: total }, (_, i) => (
                <span key={i} className={`rd ${match.history[i] ? `rd-${match.history[i].winner}` : ''}`} />
              ))}
            </div>
          </div>
          <div className="side cpu">
            <small>{t('m_cpu')}</small>
            <b>{match.score.cpu}</b>
          </div>
        </div>

        {phase === 'end' ? (
          <>
            <div className="match-over">
              <h2 className={`over-${outcome}`}>{outcome === 'player' ? t('m_win') : outcome === 'cpu' ? t('m_lose') : t('m_draw')}</h2>
              <ol className="recap">
                {match.history.map((h, i) => {
                  const def = STAT_BY_KEY[h.stat];
                  return (
                    <li key={i} className={`rd-${h.winner}`} style={{ animationDelay: `${0.25 + i * 0.07}s` }}>
                      <span className="rc-n">{i + 1}</span>
                      <span className="rc-stat">
                        {statLabel(h.stat)}
                        <small className="muted">
                          {h.chooser === 'player' ? t('m_byYou') : t('m_byCpu')}
                          {h.jolly ? ` · ${h.jolly === 'drs' ? 'DRS' : 'SC'}` : ''}
                        </small>
                      </span>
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
            </div>
            {coach(lesson === 0 ? t('tu_end_d', { n: ROUNDS }) : t('tu_end2_d'))}
            <div className="match-actions">
              <button className="btn primary next-btn" onClick={() => setPhase(lesson === 0 ? 'stats' : 'outro')}>
                {t('ob_next')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="stat-chips">
              {STATS.map((s) => {
                const h = match.history.find((x) => x.stat === s.key);
                return (
                  <span key={s.key} className={`stat-chip ${h ? `used rd-${h.winner}` : ''}`} title={statLabel(s.key)}>
                    {statShort(s.key)}
                  </span>
                );
              })}
            </div>
            {coach(coachText())}
            {phase === 'result' && last ? (
              <>
                <div className={`duel-stack revealed clash-${last.winner}`}>
                  <div className="duel-me">
                    <CardView
                      card={last.playerCard}
                      highlight={last.stat}
                      result={last.winner === 'player' ? 'win' : last.winner === 'cpu' ? 'lose' : 'tie'}
                    />
                  </div>
                  <div className="duel-opp flip-reveal" key={`cpu-${match.round}`}>
                    <CardView
                      card={last.cpuCard}
                      highlight={last.stat}
                      result={last.winner === 'cpu' ? 'win' : last.winner === 'player' ? 'lose' : 'tie'}
                    />
                  </div>
                </div>
                <div className={`compare compare-${last.winner}`}>
                  <span className="you">
                    {last.playerCard.driver.abbreviation} <b>{formatStat(STAT_BY_KEY[last.stat], last.playerCard.stats[last.stat])}</b>
                    {last.jolly && <span className={`rj-used rj-${last.jolly}`}>{last.jolly === 'drs' ? 'DRS' : 'SC'}</span>}
                  </span>
                  <small>{statShort(last.stat)}</small>
                  <span className="opp">
                    <b>{formatStat(STAT_BY_KEY[last.stat], last.cpuCard.stats[last.stat])}</b> {last.cpuCard.driver.abbreviation}
                  </span>
                </div>
                <div className="match-actions">
                  <button
                    className="btn primary next-btn"
                    onClick={() => {
                      sfx('tap');
                      setPhase(outcome ? 'end' : 'play');
                    }}
                  >
                    {outcome ? t('m_final') : t('m_next')}
                  </button>
                </div>
              </>
            ) : (
              <>
                {step.jolly && !cpuTurn && (
                  <div className="rj-arm tu-jolly">
                    {JOLLY_KINDS.map((k) => (
                      <button
                        key={k}
                        className={`rj-chip rj-${k} ${armed === k ? 'on' : ''} ${needJolly && k === step.jolly ? 'tu-glow' : ''}`}
                        disabled={k !== step.jolly}
                        aria-pressed={armed === k}
                        onClick={() => {
                          sfx('tap');
                          setArmed(armed === k ? null : k);
                        }}
                      >
                        <b>{k === 'drs' ? 'DRS' : 'SC'}</b>
                      </button>
                    ))}
                  </div>
                )}
                <div className={`duel-stack ${cpuTurn ? 'waiting' : ''} ${cpuTurn || needJolly ? '' : 'tu-pick'}`}>
                  <div className="duel-me deal-in" key={`me-${lesson}-${match.round}`}>
                    <CardView
                      card={match.player[match.round]}
                      onPickStat={cpuTurn ? undefined : play}
                      lockedStats={[...new Set([...match.usedStats, ...locked])]}
                      highlight={cpuPick ?? undefined}
                    />
                  </div>
                  <div className="duel-opp deal-in cpu" key={`back-${lesson}-${match.round}`}>
                    <CardBack label={t('m_cpuCard', { a: match.round + 1, b: total })} />
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
