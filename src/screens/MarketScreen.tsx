import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeftRight, Check, ChevronLeft, ChevronRight, Plus, Search, UserPlus, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { coin } from '../lib/season';
import { ALL_CARDS, CARD_BY_ID, rarityLabel } from '../game/cards';
import type { Progress } from '../game/collection';
import { canGive, giveable, MARKET_FILL_DAILY, MARKET_OPEN_MAX, MARKET_REWARD, MARKET_TTL_MS, MARKET_WANTS_MAX, tradeableCard } from '../game/trade';
import type { Account } from '../hooks/useAccount';
import type { GameRequest, GameResponse, MarketInfo, MarketOffer } from '../server/types';
import type { Card, Rarity } from '../types';
import { CardView } from '../components/CardView';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { askConfirm } from '../components/ConfirmDialog';
import { DevTag, PlayerTag } from '../components/Ranked';
import { haptic, sfx } from '../lib/feedback';
import { callGame } from '../lib/api';

/*
 * Bacheca scambi (con tutti): le tue offerte, le offerte degli altri (prima quelle che puoi aiutare) e la
 * finestra per mettere in bacheca un doppione chiedendo fino a 3 carte della stessa rarità. Regole in game/trade.ts.
 */
interface Props {
  account: Account;
  progress: Progress;
  today: string;
  tabs: ReactNode; // schede Campionato / Amici / Scambi
  call: (req: GameRequest) => Promise<GameResponse | null>; // con avviso d'errore e progressi aggiornati
  onProfile: () => void;
}

const RARITY_ORDER: Rarity[] = ['leggendaria', 'platino', 'oro', 'pioniere', 'classica', 'argento', 'bronzo'];
const byValue = (a: Card, b: Card) => RARITY_ORDER.indexOf(a.rarity) - RARITY_ORDER.indexOf(b.rarity) || b.ovr - a.ovr || a.id.localeCompare(b.id);
const cardName = (id: string | null | undefined) => {
  const c = id ? CARD_BY_ID.get(id) : undefined;
  return c ? `${c.driver.name} · ${c.team.name}` : '';
};
const POLL_MS = 30_000;

function left(ms: number) {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
}

export function MarketScreen({ account, progress, today, tabs, call, onProfile }: Props) {
  const { t } = useI18n();
  const [info, setInfo] = useState<MarketInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<'help' | 'all' | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [, tick] = useState(0);

  async function load(quiet = true) {
    // controllo periodico silenzioso; il primo caricamento mostra l'eventuale errore
    const r = quiet ? await callGame({ action: 'market_list', date: today }).catch(() => null) : await call({ action: 'market_list', date: today });
    if (r?.market) setInfo(r.market);
  }
  useEffect(() => {
    if (!account.online) return;
    void load(false);
    const id = setInterval(() => {
      tick((n) => n + 1);
      void load();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [account.online, today]); // eslint-disable-line react-hooks/exhaustive-deps

  const now = Date.now();
  const offers = (info?.offers ?? []).filter((o) => o.status === 'done' || o.expiresAt > now);
  const mine = offers.filter((o) => o.mine || o.status === 'done');
  const board = offers.filter((o) => !o.mine && o.status === 'open');
  const helpable = (o: MarketOffer) => o.wants.some((w) => canGive(progress, CARD_BY_ID.get(w)));
  const canHelp = board.filter(helpable);
  const view = filter ?? (canHelp.length ? 'help' : 'all');
  const shown = view === 'help' ? canHelp : board;
  const openMine = mine.filter((o) => o.mine && o.status === 'open').length;
  const fillsFull = (info?.fillsToday ?? 0) >= MARKET_FILL_DAILY;

  async function act(req: GameRequest) {
    if (busy) return null;
    setBusy(true);
    const r = await call(req);
    setBusy(false);
    if (r?.market) setInfo(r.market);
    else void load();
    return r;
  }

  async function fill(o: MarketOffer, want: string) {
    const ok = await askConfirm(
      t('mk_confirm', { want: cardName(want), name: o.ownerName ?? '?', give: cardName(o.give), c: MARKET_REWARD }),
      { confirmLabel: t('mk_give') },
    );
    if (!ok) return;
    const r = await act({ action: 'market_fill', offer: o.id, want, date: today });
    if (r?.marketReward !== undefined) {
      setNote(t('mk_done', { card: cardName(o.give), c: r.marketReward }));
      sfx('select');
      haptic('success');
    }
  }

  async function addFriend(o: MarketOffer) {
    const r = await act({ action: 'friend_add_offer', offer: o.id });
    if (r) setAdded((s) => new Set(s).add(o.id));
  }

  const friendBtn = (o: MarketOffer) =>
    o.friend || added.has(o.id) ? (
      <span className="mk-friend ok">
        <Check size={14} /> {t('mk_friendAdded')}
      </span>
    ) : (
      <button className="btn ghost small mk-friend" disabled={busy} onClick={() => addFriend(o)}>
        <UserPlus size={14} /> {t('mk_addFriend')}
      </button>
    );

  if (!account.online) {
    return (
      <div className="screen market">
        <header className="screen-head">{tabs}</header>
        <section className="panel">
          <b>
            <ArrowLeftRight size={16} /> {t('mk_title')}
          </b>
        <ol className="mk-how">
          <li>
            <span>1</span> {t('mk_how1')}
          </li>
          <li>
            <span>2</span> {t('mk_how2', { n: MARKET_WANTS_MAX })}
          </li>
          <li>
            <span>3</span> {t('mk_how3', { c: MARKET_REWARD, h: MARKET_TTL_MS / 3_600_000 })}
          </li>
        </ol>
          <button className="btn primary block" onClick={onProfile}>
            {t('rk_needProfile')}
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="screen market">
      <header className="screen-head">{tabs}</header>

      <section className="panel mk-intro">
        <div className="mk-head">
          <b>
            <ArrowLeftRight size={16} /> {t('mk_title')}
          </b>
        </div>
        <ol className="mk-how">
          <li>
            <span>1</span> {t('mk_how1')}
          </li>
          <li>
            <span>2</span> {t('mk_how2', { n: MARKET_WANTS_MAX })}
          </li>
          <li>
            <span>3</span> {t('mk_how3', { c: MARKET_REWARD, h: MARKET_TTL_MS / 3_600_000 })}
          </li>
        </ol>
        <button className="btn primary block mk-newbtn" disabled={openMine >= MARKET_OPEN_MAX || busy} onClick={() => setCreating(true)}>
          <Plus size={17} /> {t('mk_new')}
        </button>
        {openMine >= MARKET_OPEN_MAX && <p className="muted small">{t('mk_openMax', { n: MARKET_OPEN_MAX })}</p>}
        {note && <p className="tr-done">{note}</p>}
      </section>

      {mine.length > 0 && (
        <section className="panel">
          <b>{t('mk_mine')}</b>
          <ul className="mk-list">
            {mine.map((o) => (
              <li key={o.id} className={`mk-offer ${o.status}`}>
                {o.status === 'done' ? (
                  <>
                    <small className="mk-who">
                      {o.mine
                        ? t('mk_gotFrom', { name: o.takerName ?? '?', card: cardName(o.got) })
                        : t('mk_gaveTo', { name: o.ownerName ?? '?', card: cardName(o.got) })}
                    </small>
                    <div className="mk-row">
                      <div className="mk-give">
                        <CardView card={CARD_BY_ID.get(o.mine ? o.got! : o.give)!} size="sm" />
                        <div className="mk-gname">
                          <small className="mk-label">{t('mk_youGot')}</small>
                          <b>{CARD_BY_ID.get(o.mine ? o.got! : o.give)?.driver.name}</b>
                          {!o.mine && <small>+{MARKET_REWARD} {coin()}</small>}
                          {friendBtn(o)}
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <small className="mk-who">{t('mk_left', { t: left(o.expiresAt - now) })}</small>
                    <OfferCards offer={o} />
                    <div className="tr-actions">
                      <button className="btn ghost small" disabled={busy} onClick={() => act({ action: 'market_cancel', offer: o.id, date: today })}>
                        {t('tr_cancel')}
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel">
        <div className="mk-head">
          <b>{t('mk_board')}</b>
          <small className={`tr-today ${fillsFull ? 'full' : ''}`}>{t('mk_fills', { n: info?.fillsToday ?? 0, max: MARKET_FILL_DAILY })}</small>
        </div>
        <div className="mk-filter" role="tablist">
          {(['help', 'all'] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setFilter(v)}>
              {t(v === 'help' ? 'mk_canHelp' : 'mk_all')} <span>{v === 'help' ? canHelp.length : board.length}</span>
            </button>
          ))}
        </div>
        {!info ? (
          <p className="muted center">…</p>
        ) : shown.length === 0 ? (
          <p className="muted tr-hint">{board.length && view === 'help' ? t('mk_emptyHelp') : t('mk_empty')}</p>
        ) : (
          <ul className="mk-list">
            {shown.map((o) => (
              <li key={o.id} className="mk-offer">
                <div className="mk-owner">
                  {o.avatar ? <PlayerAvatar avatar={o.avatar} size={30} /> : <span className="mk-dot" />}
                  <span className="mk-oname">
                    <b>
                      {o.ownerName ?? '?'} {o.ownerDev && <DevTag />} {o.ownerTag && <PlayerTag tag={o.ownerTag} />}
                    </b>
                    <small className="muted">{t('mk_left', { t: left(o.expiresAt - now) })}</small>
                  </span>
                  {friendBtn(o)}
                </div>
                <OfferCards offer={o} progress={progress} disabled={busy || fillsFull} onGive={(w) => fill(o, w)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {creating && (
        <OfferSheet
          progress={progress}
          busy={busy}
          onClose={() => setCreating(false)}
          onPublish={async (give, wants) => {
            const r = await act({ action: 'market_offer', give, wants, date: today });
            if (r?.market) {
              setCreating(false);
              setNote(t('mk_posted', { h: MARKET_TTL_MS / 3_600_000 }));
              haptic('success');
            }
          }}
        />
      )}
    </div>
  );
}

// sopra la carta offerta (con nome e scuderia), sotto le carte cercate; con onGive, "Cedi" sotto quelle che hai doppie
function OfferCards({ offer, progress, disabled, onGive }: { offer: MarketOffer; progress?: Progress; disabled?: boolean; onGive?: (want: string) => void }) {
  const { t } = useI18n();
  const give = CARD_BY_ID.get(offer.give);
  if (!give) return null;
  return (
    <div className="mk-cards">
      <div className="mk-line">
        <small className="mk-label">{t('mk_offers')}</small>
        <div className="mk-give">
          <CardView card={give} size="sm" />
          <div className="mk-gname">
            <b>{give.driver.name}</b>
            <small>{give.team.name}</small>
            <span className={`mk-rarity rarity-${give.rarity}`}>{rarityLabel(give.rarity)}</span>
            {progress && !progress.owned[give.id] && <span className="mk-new">{t('mk_newCard')}</span>}
          </div>
        </div>
      </div>
      <div className="mk-line">
        <small className="mk-label">{t('mk_oneOf')}</small>
        <div className="mk-wants-row">
          {offer.wants.map((w) => {
            const c = CARD_BY_ID.get(w);
            if (!c) return null;
            const mine = progress ? canGive(progress, c) : false;
            return (
              <div key={w} className={`mk-want ${progress && !mine ? 'dim' : ''}`}>
                <CardView card={c} size="sm" />
                {onGive && mine && (
                  <button className="btn primary small block" disabled={disabled} onClick={() => onGive(w)}>
                    {t('mk_give')} +{MARKET_REWARD}
                    {coin()}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const WANTS_PAGE = 12;

// griglia di carte da scegliere, 12 alla volta ("Mostra altre")
function PickGrid({ cards, more, onMore, onPick, selected, count }: { cards: Card[]; more: number; onMore: () => void; onPick: (c: Card) => void; selected?: string[]; count?: (c: Card) => number }) {
  const { t } = useI18n();
  if (!cards.length) return <p className="muted">{t('mk_noResults')}</p>;
  const shown = cards.slice(0, WANTS_PAGE * (more + 1));
  return (
    <>
      <div className="mk-grid">
        {shown.map((c) => (
          <button key={c.id} className={`tr-pick ${selected?.includes(c.id) ? 'on' : ''}`} onClick={() => onPick(c)}>
            <CardView card={c} size="sm" count={count?.(c)} />
          </button>
        ))}
      </div>
      {shown.length < cards.length && (
        <button className="btn ghost small block" onClick={onMore}>
          {t('mk_more', { n: cards.length - shown.length })}
        </button>
      )}
    </>
  );
}

// nuova offerta, un passo alla volta: 1 la rarità, 2 il doppione, 3 fino a 3 carte di quella rarità che non hai
function OfferSheet({ progress, busy, onClose, onPublish }: { progress: Progress; busy: boolean; onClose: () => void; onPublish: (give: string, wants: string[]) => void }) {
  const { t } = useI18n();
  const [rar, setRar] = useState<Rarity | null>(null);
  const [give, setGive] = useState<string | null>(null);
  const [wants, setWants] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [team, setTeam] = useState('');
  const [more, setMore] = useState(0);
  const step = !rar ? 1 : !give ? 2 : 3;
  // per ogni rarità: i tuoi doppioni e quante carte ti mancano (solo le rarità in cui puoi offrire qualcosa)
  const groups = useMemo(() => {
    const dupes = giveable(progress);
    return RARITY_ORDER.map((r) => ({
      rarity: r,
      dupes: dupes.filter((c) => c.rarity === r).sort(byValue),
      missing: ALL_CARDS.filter((c) => tradeableCard(c) && c.rarity === r && !progress.owned[c.id]).length,
    })).filter((g) => g.dupes.length && g.missing);
  }, [progress]);
  const group = groups.find((g) => g.rarity === rar);
  const giveCard = give ? CARD_BY_ID.get(give) : undefined;
  const missing = useMemo(
    () => (rar ? ALL_CARDS.filter((c) => tradeableCard(c) && c.rarity === rar && !progress.owned[c.id]).sort(byValue) : []),
    [rar, progress],
  );
  const s = q.trim().toLowerCase();
  const filtered = (list: Card[]) =>
    list.filter((c) => (!team || c.team.name === team) && (!s || c.driver.name.toLowerCase().includes(s) || c.team.name.toLowerCase().includes(s)));
  const options = filtered(missing);
  const resetFilters = () => {
    setQ('');
    setTeam('');
    setMore(0);
  };
  function pickGive(id: string) {
    setGive(id);
    resetFilters();
  }
  // ricerca per nome e scelta della scuderia (tra quelle delle carte in elenco)
  const filters = (list: Card[]) =>
    list.length > WANTS_PAGE ? (
      <div className="mk-filters">
        <label className="mk-search">
          <Search size={16} />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setMore(0);
            }}
            placeholder={t('mk_search')}
          />
        </label>
        <select
          className="mk-team"
          value={team}
          onChange={(e) => {
            setTeam(e.target.value);
            setMore(0);
          }}
        >
          <option value="">{t('mk_allTeams')}</option>
          {[...new Set(list.map((c) => c.team.name))].sort().map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>
    ) : null;

  function toggle(id: string) {
    setWants((w) => (w.includes(id) ? w.filter((x) => x !== id) : w.length >= MARKET_WANTS_MAX ? w : [...w, id]));
  }
  function back() {
    resetFilters();
    if (step === 3) {
      setGive(null);
      setWants([]);
    } else setRar(null);
  }

  return (
    <div className="overlay sheet-backdrop" onClick={onClose}>
      <div className="sheet trade-sheet mk-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sheet-grip" />
        <header className="sheet-head">
          {step > 1 ? (
            <button className="icon-btn" onClick={back} aria-label={t('back')}>
              <ChevronLeft size={22} />
            </button>
          ) : null}
          <h2>{t('mk_new')}</h2>
          <button className="icon-btn" onClick={onClose} aria-label={t('close')}>
            <X size={20} />
          </button>
        </header>
        <ol className="mk-steps" aria-hidden>
          {[1, 2, 3].map((n) => (
            <li key={n} className={n === step ? 'on' : n < step ? 'done' : ''}>
              {n < step ? <Check size={13} /> : n}
            </li>
          ))}
        </ol>

        {step === 1 && (
          <section className="tr-step">
            <h3>{t('mk_pickRarity')}</h3>
            {groups.length === 0 ? (
              <p className="muted">{t('mk_noDupes')}</p>
            ) : (
              <div className="mk-rars">
                {groups.map((g) => (
                  <button key={g.rarity} className={`mk-rar rarity-${g.rarity}`} onClick={() => {
                      setRar(g.rarity);
                      resetFilters();
                    }}>
                    <b>{rarityLabel(g.rarity)}</b>
                    <small>
                      {t('mk_dupesN', { n: g.dupes.length })} · {t('mk_missingN', { n: g.missing })}
                    </small>
                    <ChevronRight size={18} />
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {step === 2 && group && (
          <section className="tr-step">
            <h3>{t('mk_pickGive')}</h3>
            {filters(group.dupes)}
            <PickGrid cards={filtered(group.dupes)} more={more} onMore={() => setMore((m) => m + 1)} count={(c) => progress.owned[c.id]} onPick={(c) => pickGive(c.id)} />
          </section>
        )}

        {step === 3 && giveCard && (
          <section className="tr-step">
            <div className="mk-pickedgive">
              <small>{t('mk_offers')}</small>
              <b>
                {giveCard.driver.name} · {giveCard.team.name}
              </b>
            </div>
            <h3>
              {t('mk_pickWants', { n: MARKET_WANTS_MAX })}{' '}
              <small className="muted">
                {wants.length}/{MARKET_WANTS_MAX}
              </small>
            </h3>
            {wants.length > 0 && (
              <div className="mk-chips">
                {wants.map((id) => (
                  <button key={id} className="mk-chip" onClick={() => toggle(id)}>
                    {CARD_BY_ID.get(id)?.driver.name} <X size={13} />
                  </button>
                ))}
              </div>
            )}
            {filters(missing)}
            <PickGrid cards={options} more={more} onMore={() => setMore((m) => m + 1)} selected={wants} onPick={(c) => toggle(c.id)} />
          </section>
        )}
        {step === 3 && (
          <div className="tr-footer">
            <button className="btn primary big block friend-btn" disabled={!give || !wants.length || busy} onClick={() => give && onPublish(give, wants)}>
              <ArrowLeftRight size={18} /> {t('mk_publish')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
