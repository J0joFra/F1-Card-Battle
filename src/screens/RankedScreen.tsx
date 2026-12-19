import { Check, Lock, Trophy, User } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { LEAGUES, LEAGUE_MAX_ORO, LEAGUE_MAX_TOP, PROMOTION_REWARD, leagueProgress, rankedOf } from '../game/ranked';
import type { Progress } from '../game/collection';
import { DevTag, PlayerTag, LeagueBadge, LeagueIntro, RankPlate, ShareProfileButton, TopSheet, leagueName } from '../components/Ranked';
import type { PlayerProfile } from '../game/profile';
import type { PlayerTagId } from '../server/types';
import { useEffect, useState, type ReactNode } from 'react';
import { callGame } from '../lib/api';
import { coin } from '../lib/season';

/*
 * Campionati (stile Clash Royale): il tuo campionato con le coppe, la gara online e il percorso
 * dal Karting OK-Junior alla Formula 1 con i premi di ogni promozione.
 */
interface Props {
  progress: Progress;
  online: boolean; // profilo creato: si può gareggiare online
  busy: boolean;
  onPlay: () => void;
  onProfile: () => void;
  tabs: ReactNode; // schede Campionato / Amici
  onlineNow?: number | null; // giocatori online adesso
  profile?: PlayerProfile | null; // per condividere il profilo
  username?: string | null;
  rank?: number | null; // posizione nella top 100 di oggi
  dev?: boolean; // sei lo sviluppatore del gioco
  tag?: PlayerTagId | null; // la tua etichetta speciale
  onRank?: (rank: number | null) => void; // la tua posizione appena letta (classifica in tempo reale)
}

export function RankedScreen({ progress, online, busy, onPlay, onProfile, tabs, onlineNow, profile, username, rank, dev, tag, onRank }: Props) {
  const { t } = useI18n();
  const { points, best } = rankedOf(progress);
  const { league, ratio, toNext } = leagueProgress(points);
  const [intro, setIntro] = useState(false);
  const [showTop, setShowTop] = useState(false);
  // la classifica cambia in tempo reale: entrando nella pagina si rilegge la tua posizione
  useEffect(() => {
    if (!online || !onRank) return;
    let alive = true;
    callGame({ action: 'ranked_top' })
      .then((r) => alive && onRank(r.top?.find((p) => p.me)?.rank ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [online, points]); // eslint-disable-line react-hooks/exhaustive-deps
  const road = LEAGUES.map((l, i) => ({ ...l, i })).reverse();
  return (
    <div className="screen ranked">
      <header className="screen-head">{tabs}</header>

      <section className={`rk-hero lg-${LEAGUES[league].id}`}>
        <span className="rk-pattern" aria-hidden />
        {typeof onlineNow === 'number' && (
          <span className="rk-online" title={t('rk_onlineNow', { n: onlineNow })} aria-label={t('rk_onlineNow', { n: onlineNow })}>
            <User size={15} strokeWidth={3} /> {onlineNow}
          </span>
        )}
        {online && profile && <ShareProfileButton icon profile={profile} username={username ?? null} points={points} rank={rank ?? null} />}
        <button className="rk-emblem" onClick={() => setIntro(true)} aria-label={t('rk_replay')} title={t('rk_replay')}>
          <LeagueBadge league={league} size={112} />
        </button>
        <small>{t('rk_yourLeague')}</small>
        <h3>{leagueName(league, t)}</h3>
        <div className="rk-cups">
          <Trophy size={20} /> <b>{points}</b> <span>{t('rk_cupsWord')}</span>
        </div>
        {dev && <DevTag full />}
        {tag && <PlayerTag tag={tag} full />}
        {rank ? (
          <RankPlate rank={rank} big onClick={() => setShowTop(true)} />
        ) : (
          online && (
            <button className="btn ghost small top-see" onClick={() => setShowTop(true)}>
              <Trophy size={15} /> {t('top_see')}
            </button>
          )
        )}
        <div className="bar">
          <div style={{ width: `${Math.round(ratio * 100)}%` }} />
        </div>
        <p className="muted">{toNext !== null ? t('rk_toNext', { n: toNext, league: leagueName(league + 1, t) }) : t('rk_top')}</p>
        {online ? (
          <button className="btn primary big block" onClick={onPlay} disabled={busy}>
            <Trophy size={18} /> {t('rk_play')}
          </button>
        ) : (
          <button className="btn primary block" onClick={onProfile}>
            {t('rk_needProfile')}
          </button>
        )}
      </section>

      <section className="panel rk-road">
        <b>{t('rk_road')}</b>
        <ol>
          {road.map(({ id, min, i }) => {
            const state = i === league ? 'here' : i < league ? 'done' : 'next';
            const reward = PROMOTION_REWARD[i];
            const got = i <= best;
            return (
              <li key={id} className={`rk-step ${state} lg-${id}`}>
                <LeagueBadge league={i} size={state === 'here' ? 52 : 40} />
                <div className="rk-step-info">
                  <b>{leagueName(i, t)}</b>
                  <small>
                    <Trophy size={12} /> {min} · <span className="rk-oro" /> {t('rk_maxOro', { n: LEAGUE_MAX_ORO[i] })}
                    {LEAGUE_MAX_TOP[i] === 0 && <> · {t('rk_noTop')}</>}
                  </small>
                </div>
                <div className="rk-step-side">
                  {state === 'here' && <span className="rk-here">{t('rk_here')}</span>}
                  {(reward.packs > 0 || reward.credits > 0) && (
                    <span className={`rk-reward ${got ? 'got' : ''}`}>
                      {got ? <Check size={13} /> : state === 'next' ? <Lock size={13} /> : null}
                      {reward.packs > 0 && <> 🎁 {reward.packs}</>}
                      {reward.credits > 0 && (
                        <>
                          {' '}
                          {coin()} {reward.credits}
                        </>
                      )}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {intro && <LeagueIntro league={league} onDone={() => setIntro(false)} />}
      {showTop && <TopSheet onClose={() => setShowTop(false)} onMine={onRank} />}
    </div>
  );
}
