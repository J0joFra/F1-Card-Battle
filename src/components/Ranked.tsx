import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeftRight, ChevronLeft, ChevronRight, Code2, Copy, Gift, Share2, Trophy, Users, X } from 'lucide-react';
import { useI18n, type TFn, type TKey } from '../lib/i18n';
import { callGame } from '../lib/api';
import { inviteLink, shareLink } from '../lib/links';
import { LEAGUES, LEAGUE_MAX_ORO, LEAGUE_MAX_TOP, PROMOTION_REWARD, MAX_REFERRALS, REFERRAL_PACKS, leagueProgress, rankedOf, type RankedResult } from '../game/ranked';
import type { Progress } from '../game/collection';
import type { PlayerProfile } from '../game/profile';
import type { PlayerStats, PlayerTagId, QueueInfo, TopPlayer } from '../server/actions';
import { CardView } from './CardView';
import { ALL_CARDS, CARD_BY_ID } from '../game/cards';
import { PlayerAvatar } from './PlayerAvatar';
import { BADGE_VIEWBOX, badgeMarkup } from './leagueBadges';

// Gara classificata: stemma del campionato, card in home, ricerca dell'avversario e invito agli amici.

export const leagueName = (i: number, t: TFn) => t(`lg_${LEAGUES[i].id}` as TKey);

// Colori di ogni campionato (stemma, card di condivisione)
export const BADGE: { c1: string; c2: string; trim: string; ink: string }[] = [
  { c1: '#8be04e', c2: '#3a8a1b', trim: '#eaffd9', ink: '#fff' },
  { c1: '#3cc46f', c2: '#13653a', trim: '#dcffe9', ink: '#fff' },
  { c1: '#22b8a5', c2: '#0b544c', trim: '#ccfff8', ink: '#fff' },
  { c1: '#4aa3ff', c2: '#1449a0', trim: '#e2f1ff', ink: '#fff' },
  { c1: '#ab8dff', c2: '#5427cc', trim: '#f0eaff', ink: '#fff' },
  { c1: '#ffb04f', c2: '#b0500c', trim: '#fff2df', ink: '#fff' },
  { c1: '#f4f7fb', c2: '#7d8da2', trim: '#ffffff', ink: '#243042' },
  { c1: '#ff4a3a', c2: '#940300', trim: '#ffd54a', ink: '#fff' },
];

export function LeagueBadge({ league, size = 44, className = '' }: { league: number; size?: number; className?: string }) {
  const uid = `lb${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const id = LEAGUES[league].id;
  return (
    <span className={`league-badge lg-${id} ${className}`} style={{ width: size, height: size }} aria-hidden>
      <svg viewBox={BADGE_VIEWBOX} width={size} height={size} dangerouslySetInnerHTML={{ __html: badgeMarkup(id, uid) }} />
    </span>
  );
}

// Animazione d'ingresso del campionato appena raggiunto (diversa per ogni campionato). Tocca per continuare.
export function LeagueIntro({ league, onDone }: { league: number; onDone: () => void }) {
  const { t } = useI18n();
  const id = LEAGUES[league].id;
  const reward = PROMOTION_REWARD[league];
  useEffect(() => {
    try {
      navigator.vibrate?.([30, 60, 30]);
    } catch {
      /* niente vibrazione */
    }
  }, []);
  return (
    <div className={`league-intro li-${id} lg-${id}`} role="dialog" aria-modal="true" onClick={onDone}>
      <span className="li-rays" aria-hidden />
      <span className="li-bits" aria-hidden>
        {Array.from({ length: 18 }, (_, i) => (
          <i key={i} style={{ '--a': `${i * 20}deg`, '--d': `${(i % 6) * 0.05}s` } as CSSProperties} />
        ))}
      </span>
      <div className="li-body">
        <small>{t('rk_newLeague')}</small>
        <LeagueBadge league={league} size={170} className="li-badge" />
        <h2>{leagueName(league, t)}</h2>
        <p>
          <span className="rk-oro" /> {t('rk_maxOro', { n: LEAGUE_MAX_ORO[league] })}
          {LEAGUE_MAX_TOP[league] === 0 && <> · {t('rk_noTop')}</>}
          {(reward.packs > 0 || reward.credits > 0) && (
            <>
              {' · '}
              {reward.packs > 0 && <>🎁 {reward.packs} </>}
              {reward.credits > 0 && <>🪙 {reward.credits}</>}
            </>
          )}
        </p>
        <button className="btn big li-go" onClick={onDone}>
          {t('continue')}
        </button>
      </div>
    </div>
  );
}

export function RankedPanel({ progress, online, busy, onPlay, onOpen, onProfile }: { progress: Progress; online: boolean; busy: boolean; onPlay: () => void; onOpen: () => void; onProfile: () => void }) {
  const { t } = useI18n();
  const { points } = rankedOf(progress);
  const { league, ratio, toNext } = leagueProgress(points);
  return (
    <section className={`panel ranked-panel lg-${LEAGUES[league].id}`}>
      <button className="ranked-head" onClick={onOpen} aria-label={t('rk_screen')}>
        <LeagueBadge league={league} />
        <div className="ranked-info">
          <small>{t('rk_label')}</small>
          <b>{leagueName(league, t)}</b>
          <span className="muted">
            <Trophy size={13} /> {points} {toNext !== null && <>· {t('rk_toNext', { n: toNext, league: leagueName(league + 1, t) })}</>}
          </span>
        </div>
        <ChevronRight size={20} className="ranked-go" />
      </button>
      <div className="bar small">
        <div style={{ width: `${Math.round(ratio * 100)}%` }} />
      </div>
      {online ? (
        <button className="btn primary big block" onClick={onPlay} disabled={busy}>
          <Trophy size={18} /> {t('rk_play')}
        </button>
      ) : (
        <button className="btn block" onClick={onProfile}>
          {t('rk_needProfile')}
        </button>
      )}
    </section>
  );
}

// Ricerca dell'avversario: dopo un po' senza nessuno in coda si propone di invitare un amico.
export function RankedQueue({ queue, progress, onCancel }: { queue: QueueInfo; progress: Progress; onCancel: () => void }) {
  const { t } = useI18n();
  const league = leagueProgress(rankedOf(progress).points).league;
  const [started] = useState(() => Date.now() - queue.waited);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const secs = Math.max(0, Math.floor((now - started) / 1000));
  // senza bot (non dovrebbe succedere): dopo 15 s da soli, invito a un amico
  const lonely = queue.botIn === undefined && secs >= 15 && queue.searching === 0;
  return (
    <div className="overlay modal-backdrop ranked-queue">
      <div className="modal pop" role="dialog" aria-modal="true">
        <LeagueBadge league={league} size={64} />
        <h3 className="waiting-dots">{t('rk_searching')}</h3>
        <p className="muted">
          {leagueName(league, t)} · {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}
          {queue.searching > 0 && <> · {t('rk_inQueue', { n: queue.searching })}</>}
        </p>
        {lonely && (
          <div className="rk-lonely">
            <p>
              {t('rk_lonely')}
            </p>
            <InviteFriend compact />
          </div>
        )}
        <button className="btn ghost block" onClick={onCancel}>
          <X size={16} /> {t('rk_cancel')}
        </button>
      </div>
    </div>
  );
}

// Fine gara: punti guadagnati o persi ed eventuale promozione con il suo premio.
export function RankedOutcome({ result }: { result: RankedResult }) {
  const { t } = useI18n();
  return (
    <div className={`ranked-outcome ${result.promoted !== undefined ? 'promoted' : ''}`}>
      <LeagueBadge league={result.league} size={result.promoted !== undefined ? 64 : 40} />
      <div>
        <b className={result.delta >= 0 ? 'up' : 'down'}>
          <Trophy size={14} /> {result.delta >= 0 ? '+' : ''}
          {result.delta} · {result.points}
        </b>
        {result.noPoints ? (
          <small>{t('rk_noPointsSame')}</small>
        ) : result.forfeit ? (
          <small>{t('rk_forfeitPts')}</small>
        ) : (
          result.bot && <small>{t('rk_botPts')}</small>
        )}
        {result.promoted !== undefined ? (
          <>
            <strong>{t('rk_promoted', { league: leagueName(result.promoted, t) })}</strong>
            <small>
              🎁 +{result.packs} · 🪙 +{result.credits}
            </small>
          </>
        ) : (
          <small className="muted">{leagueName(result.league, t)}</small>
        )}
      </div>
    </div>
  );
}

// Invita un amico: il tuo codice e il link da condividere; quando l'amico crea l'account ricevi i pacchetti.
export function InviteFriend({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const [info, setInfo] = useState<{ code: string; n: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let alive = true;
    callGame({ action: 'invite_code' })
      .then((r) => alive && r.inviteCode && setInfo({ code: r.inviteCode, n: r.referrals ?? 0 }))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  async function share() {
    if (!info) return;
    const res = await shareLink(t('inv_shareText', { code: info.code }), inviteLink(info.code));
    if (res === 'copied') {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }
  if (failed) return null;
  return (
    <div className={`invite-friend ${compact ? 'compact' : 'panel'}`}>
      {!compact && (
        <b>
          <Gift size={16} /> {t('inv_title')}
        </b>
      )}
      <p className="muted">{t('inv_desc', { n: REFERRAL_PACKS })}</p>
      <div className="invite-row">
        <span className="code-big small">{info?.code ?? '······'}</span>
        <button className="btn primary friend-btn" onClick={share} disabled={!info}>
          {copied ? <Copy size={16} /> : <Share2 size={16} />} {copied ? t('fr_copied') : t('inv_share')}
        </button>
      </div>
      {info && !compact && <small className="muted">{t('inv_count', { a: Math.min(info.n, MAX_REFERRALS), b: MAX_REFERRALS })}</small>}
    </div>
  );
}

// Sezione Ranked: tre schede, il campionato (gara classificata), gli amici (sfide e inviti) e la bacheca scambi
type SocialTab = 'league' | 'friends' | 'market';
export function SocialTabs({ value, onChange }: { value: SocialTab; onChange: (v: SocialTab) => void }) {
  const { t } = useI18n();
  return (
    <div className="social-tabs" role="tablist">
      {(['league', 'friends', 'market'] as const).map((v) => (
        <button key={v} role="tab" aria-selected={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {v === 'league' ? <Trophy size={16} /> : v === 'friends' ? <Users size={16} /> : <ArrowLeftRight size={16} />}{' '}
          {t(v === 'league' ? 'soc_league' : v === 'friends' ? 'soc_friends' : 'soc_market')}
        </button>
      ))}
    </div>
  );
}

// Targhetta dorata della top 100 Ranked: "#posizione" (classifica del giorno); con onClick apre la top 100
export function RankPlate({ rank, big = false, onClick }: { rank: number; big?: boolean; onClick?: () => void }) {
  const { t } = useI18n();
  const inner = (
    <>
      {big && <small>{t('rk_top100')}</small>}#{rank}
    </>
  );
  return onClick ? (
    <button className={`rank-plate ${big ? 'big' : ''} tap`} title={t('rk_rankHint')} onClick={onClick}>
      {inner}
    </button>
  ) : (
    <span className={`rank-plate ${big ? 'big' : ''}`} title={t('rk_rankHint')}>
      {inner}
    </span>
  );
}

// Etichetta dello sviluppatore del gioco, accanto al nome (visibile a tutti)
export function DevTag({ full = false }: { full?: boolean }) {
  const { t } = useI18n();
  return (
    <span className={`dev-tag ${full ? 'full' : ''}`} title={t('dev_title')}>
      <Code2 size={full ? 13 : 11} strokeWidth={3} /> {full ? t('dev_tag') : 'DEV'}
    </span>
  );
}

// Etichette speciali date dallo sviluppatore a qualche giocatore (uguali in tutte le lingue)
const TAGS: Record<PlayerTagId, { label: string; icon: string }> = {
  pro: { label: 'PRO PLAYER', icon: '🏎️' },
  unpacker: { label: 'UNPACKER', icon: '📦' },
  tester: { label: '1ª TESTER', icon: '🧪' },
};
export function PlayerTag({ tag, full = false }: { tag: PlayerTagId; full?: boolean }) {
  const t = TAGS[tag];
  if (!t) return null;
  return (
    <span className={`dev-tag player-tag tag-${tag} ${full ? 'full' : ''}`}>
      <i aria-hidden>{t.icon}</i> {t.label}
    </span>
  );
}

const TOP_POLL_MS = 10_000;

// Scheda di un giocatore della classifica: campionato, coppe, partite, collezione e le sue carte migliori
function PlayerCard({ row }: { row: TopPlayer }) {
  const { t } = useI18n();
  const [p, setP] = useState<PlayerStats | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    callGame({ action: 'player_stats', player: row.id })
      .then((r) => alive && (r.player ? setP(r.player) : setError(true)))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [row.id]);
  const league = leagueProgress(p?.points ?? row.points).league;
  const games = p ? p.wins + p.losses + p.draws : 0;
  const fav = p?.favorite ? ALL_CARDS.find((c) => c.driver.id === p.favorite)?.driver.name : null;
  const stat = (label: string, value: string | number) => (
    <div className="ps-stat">
      <b>{value}</b>
      <small>{label}</small>
    </div>
  );
  return (
    <div className="ps-card">
      <div className={`ps-head lg-${LEAGUES[league].id}`}>
        <span className="top-av big">
          {row.avatar ? <PlayerAvatar avatar={row.avatar} size={72} /> : <span className="top-av-empty" />}
          {row.online && <i className="top-on" title={t('top_isOnline')} />}
        </span>
        <div className="ps-id">
          <b>
            {row.name ?? '?'} {row.me && <small className="muted">({t('tr_you')})</small>}
          </b>
          {row.dev && <DevTag full />}
          {row.tag && <PlayerTag tag={row.tag} full />}
          <small className="muted">{row.online ? t('top_isOnline') : leagueName(league, t)}</small>
        </div>
        <span className="ps-rank">#{p?.rank ?? row.rank}</span>
      </div>
      <div className="ps-league">
        <LeagueBadge league={league} size={44} />
        <div>
          <b>{leagueName(league, t)}</b>
          <small>
            <Trophy size={13} /> {p?.points ?? row.points} {t('rk_cupsWord')}
            {p && p.best > league && <> · {t('ps_bestLeague')}: {leagueName(p.best, t)}</>}
          </small>
        </div>
      </div>
      {!p ? (
        <p className="muted center">{error ? t('ps_notFound') : '…'}</p>
      ) : (
        <>
          <div className="ps-grid">
            {stat(t('ps_wins'), p.wins)}
            {stat(t('ps_losses'), p.losses)}
            {stat(t('ps_rate'), games ? `${Math.round((p.wins / games) * 100)}%` : '—')}
            {stat(t('ps_pvp'), p.pvpWins)}
            {stat(t('ps_packs'), p.packs)}
            {stat(t('ps_collection'), `${p.cards}/${p.total}`)}
          </div>
          {fav && (
            <p className="ps-fav">
              ❤️ {t('ps_fav')}: <b>{fav}</b>
            </p>
          )}
          {p.best3.length > 0 && (
            <section className="ps-best">
              <small className="mk-label">{t('ps_best')}</small>
              <div className="mk-wants-row">
                {p.best3.map((id) => {
                  const c = CARD_BY_ID.get(id);
                  return c ? <CardView key={id} card={c} size="sm" /> : null;
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

// Tendina dal basso con la top 100 Ranked di oggi: posizione, giocatore, coppe e chi è online
export function TopSheet({ onClose, onMine }: { onClose: () => void; onMine?: (rank: number | null) => void }) {
  const { t } = useI18n();
  const [top, setTop] = useState<TopPlayer[] | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<TopPlayer | null>(null); // scheda del giocatore toccato
  const meRef = useRef<HTMLLIElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const scrollTop = useRef(0);
  // classifica in tempo reale: si ricarica ogni pochi secondi finché la tendina è aperta
  useEffect(() => {
    let alive = true;
    const load = () =>
      callGame({ action: 'ranked_top' })
        .then((r) => {
          if (!alive) return;
          const list = r.top ?? [];
          setTop(list);
          onMine?.(list.find((p) => p.me)?.rank ?? null);
        })
        .catch(() => alive && setError(true));
    void load();
    const id = setInterval(load, TOP_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const scrolled = useRef(false);
  useEffect(() => {
    if (top && !scrolled.current) {
      scrolled.current = true;
      meRef.current?.scrollIntoView({ block: 'center' });
    }
  }, [top]);
  // tornando dalla scheda di un giocatore, la lista riparte da dove eri
  useEffect(() => {
    if (!open && listRef.current) listRef.current.scrollTop = scrollTop.current;
  }, [open]);
  const online = top?.filter((p) => p.online).length ?? 0;
  return (
    <div className="overlay sheet-backdrop" onClick={onClose}>
      <div className="sheet top-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sheet-grip" />
        <header className="sheet-head">
          {open && (
            <button className="icon-btn" onClick={() => setOpen(null)} aria-label={t('back')}>
              <ChevronLeft size={22} />
            </button>
          )}
          <h2>
            <Trophy size={20} /> {t('rk_top100')}
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label={t('close')}>
            <X size={20} />
          </button>
        </header>
        <p className="muted small top-sub">
          {t('top_sub')}
          {top && top.length > 0 && <> · <span className="top-on-dot" /> {t('top_online', { n: online })}</>}
        </p>
        {open ? (
          <PlayerCard row={open} />
        ) : !top ? (
          <p className="muted center">{error ? t('err_network') : '…'}</p>
        ) : top.length === 0 ? (
          <p className="muted center">{t('top_empty')}</p>
        ) : (
          <ol className="top-list" ref={listRef}>
            {top.map((p) => (
              <li
                key={p.id}
                ref={p.me ? meRef : undefined}
                className={`${p.me ? 'me' : ''} ${p.dev ? 'dev' : ''} ${p.rank <= 3 ? `podium p${p.rank}` : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => {
                  scrollTop.current = listRef.current?.scrollTop ?? 0;
                  setOpen(p);
                }}
              >
                <span className="top-rank">{p.rank <= 3 ? ['🥇', '🥈', '🥉'][p.rank - 1] : p.rank}</span>
                <span className="top-av">
                  {p.avatar ? <PlayerAvatar avatar={p.avatar} size={36} /> : <span className="top-av-empty" />}
                  {p.online && <i className="top-on" title={t('top_isOnline')} />}
                </span>
                <span className="top-name">
                  <b>
                    {p.name ?? '?'} {p.me && <small className="muted">({t('tr_you')})</small>}
                  </b>
                  <span className="top-meta">
                    {p.dev ? <DevTag full /> : p.tag ? <PlayerTag tag={p.tag} full /> : <small className="muted">{leagueName(leagueProgress(p.points).league, t)}</small>}
                  </span>
                </span>
                <span className="top-pts">
                  <Trophy size={14} /> {p.points}
                </span>
                <ChevronRight size={16} className="top-go" />
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

// Condividi il tuo profilo (immagine per storie e post di Instagram, WhatsApp…)
export function ShareProfileButton({ profile, username, points, rank, icon }: { profile: PlayerProfile; username: string | null; points: number; rank: number | null; icon?: boolean }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  async function share() {
    if (busy) return;
    setBusy(true);
    try {
      const { profileCard, shareImage, isIos } = await import('../lib/shareCard');
      const league = leagueProgress(points).league;
      const blob = await profileCard({
        nickname: profile.nickname,
        username,
        avatar: profile.avatar,
        league,
        leagueName: leagueName(league, t),
        points,
        rank,
        texts: { top100: t('rk_top100'), cups: t('rk_cupsN', { n: points }), challenge: t('rk_cardChallenge'), free: t(isIos() ? 'rk_cardFreeIos' : 'rk_cardFree') },
      });
      await shareImage(blob, rank ? t('rk_shareRank', { n: rank }) : t('rk_shareLeague', { league: leagueName(league, t), n: points }));
    } finally {
      setBusy(false);
    }
  }
  if (icon)
    return (
      <button className="rk-share-ic" onClick={() => void share()} disabled={busy} aria-label={t('rk_shareProfile')} title={t('rk_shareProfile')}>
        <Share2 size={17} strokeWidth={2.6} />
      </button>
    );
  return (
    <button className="btn ghost block rk-share" onClick={() => void share()} disabled={busy}>
      <Share2 size={18} /> {busy ? '…' : t('rk_shareProfile')}
    </button>
  );
}
