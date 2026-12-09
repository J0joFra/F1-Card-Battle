import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Card, Rarity, StatKey } from '../types';
import { ArrowDownUp, ArrowLeft, Check, Dices, Gauge, LayoutGrid, List, Minus, Play, Plus, Search, Trash2, Trophy, X, Sparkles } from 'lucide-react';
import { STATS, formatStat, rarityLabel, statLabel, statShort } from '../game/cards';
import { useI18n } from '../lib/i18n';
import { HelpButton } from '../components/TutorialSection';
import { CardView } from '../components/CardView';
import { FlipCard } from '../components/FlipCard';
import { useProgressive } from '../hooks/useProgressive';
import { boostsOf, DECK_SLOTS, FREE_CAPS, RANKED_SLOTS, activeSlot, autoFillDeck, deckCapsOf, ownedCards, rankedActiveSlot, savedDeck, savedRankedDeck, type Progress } from '../game/collection';
import { LEAGUE_MAX_TOP, leagueOf } from '../game/ranked';
import { leagueName } from '../components/Ranked';
import { DECK_SIZE, JOLLY_KINDS, percentile } from '../game/engine';
import { CLASSIC, addBlock, deckProblems, decksProblems, fillDeck, fitsMode, rarityCaps, MIN_DIFFERENT, type MatchMode, type SlotBlock } from '../game/deckRules';
import type { TKey } from '../lib/i18n';

interface Props {
  progress: Progress;
  // pagina Mazzi: salva i 3 mazzi con lo slot in uso e i 2 mazzi della Ranked con quello scelto
  onSave?: (decks: string[][], active: number, ranked: string[][], rankedActive: number) => void;
  startSlot?: number; // linguetta da aprire (0-2 mazzi, 3-4 mazzi della Ranked)
  // partita a tema (modalità o sfida del giorno): un solo mazzo con le card adatte, poi «Gioca»
  mode?: MatchMode;
  onPlay?: (deck: Card[]) => void;
  onBack?: () => void;
  onShopJolly?: () => void; // apre il Negozio sui jolly di gara
  title?: string;
  banner?: string;
}

type View = 'cards' | 'table';

const RARITY_RANK: Record<Rarity, number> = {
  leggendaria: 4,
  platino: 3,
  oro: 2,
  argento: 1,
  bronzo: 0,
  pioniere: -1,
  classica: -1,
};
const VIEW_KEY = 'f1-card-battle:deck-view';
const SHOW_FIRST = 24;
const BLOCK_LABEL: Record<SlotBlock, TKey> = {
  full: 'deck_full',
  rarity: 'deck_rarityFull',
  allDecks: 'deck_blockAll',
  similar: 'deck_blockSimilar',
};

// Fascia di una statistica rispetto a tutte le card giocabili: 10 fasce da 10% (decili della sua distribuzione),
// 0 = il 10% peggiore (rosso), 9 = il 10% migliore (verde), a metà il giallo.
const decileOf = (key: StatKey, value: number) => {
  const p = percentile(key, value); // 1 = il valore migliore tra tutte le card (già girato per le metriche ↓)
  return Math.min(9, Math.max(0, Math.floor(p * 10)));
};
// 10 colori dal rosso al verde passando per il giallo (testo scuro sulle fasce chiare)
const DECILE_BG = ['#c62828', '#e04a2b', '#ee6f2b', '#f5982a', '#f7c21e', '#e3cf26', '#b8cd2e', '#7fbf38', '#45a83f', '#1f8a3d'];
const DECILE_DARK = [false, false, false, true, true, true, true, false, false, false];
const decileStyle = (d: number) => ({ '--bg': DECILE_BG[d], '--fg': DECILE_DARK[d] ? '#1d1d1d' : '#fff' }) as CSSProperties;

// forza del mazzo: overall medio delle sue card
const avgOvr = (d: Card[]) => (d.length ? Math.round(d.reduce((n, c) => n + c.ovr, 0) / d.length) : null);

function savedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards';
  } catch {
    return 'cards';
  }
}

export function DeckBuilderScreen({ progress, onSave, startSlot, mode = CLASSIC, onPlay, onBack, onShopJolly, title, banner }: Props) {
  const { t } = useI18n();
  const themed = !!onPlay;
  // le card che si possono usare: tutte quelle possedute, o solo quelle adatte alla modalità
  const usable = useMemo(() => ownedCards(progress).filter((c) => fitsMode(mode, c)), [progress, mode]);
  // limiti di rarità dei mazzi: Oro libere, max 2 tra Platino e Leggendaria (i limiti del campionato valgono solo in Ranked)
  const maxOro = FREE_CAPS;
  const rankedCaps = deckCapsOf(progress);
  const league = leagueOf(progress.ranked?.points ?? 0);
  // 3 mazzi salvati (stile Clash Royale) con le linguette 1-2-3, più i 2 mazzi della Ranked (🏆4, 🏆5):
  // quelli valgono solo in Ranked, con i limiti del campionato, e non devono essere diversi dagli altri
  const isRanked = (i: number) => !themed && i >= DECK_SLOTS;
  const capsOf = (i: number) => (isRanked(i) ? rankedCaps : maxOro);
  const firstSlot = themed ? 0 : startSlot !== undefined && startSlot >= 0 && startSlot < DECK_SLOTS + RANKED_SLOTS ? startSlot : activeSlot(progress);
  const [slot, setSlot] = useState(firstSlot);
  // ultimo mazzo scelto tra 1-3 (quello in uso) e tra i 2 della Ranked
  const [classicActive, setClassicActive] = useState(() => (firstSlot < DECK_SLOTS ? firstSlot : activeSlot(progress)));
  const [rankedActive, setRankedActive] = useState(() => (firstSlot >= DECK_SLOTS ? firstSlot - DECK_SLOTS : rankedActiveSlot(progress)));
  // gli altri mazzi tra 1-3: il mazzo in modifica deve restare diverso da loro (Ranked e mazzi a tema esclusi)
  const othersOf = (all: Card[][], i: number) => (themed || isRanked(i) ? [] : all.slice(0, DECK_SLOTS).filter((_, j) => j !== i));
  const fillSlot = (all: Card[][], i: number, d: Card[]) => autoFillDeck(progress, d, Math.random, othersOf(all, i), capsOf(i));
  // uno slot vuoto (o incompleto) lo completiamo noi la prima volta che lo apri: si gioca subito
  const [initial] = useState(() => {
    if (themed) return { drafts: [fillDeck(usable, [], mode, Math.random, true, [], false, maxOro)] };
    const saved = [
      ...Array.from({ length: DECK_SLOTS }, (_, i) => savedDeck(progress, i)),
      ...Array.from({ length: RANKED_SLOTS }, (_, i) => savedRankedDeck(progress, i)),
    ];
    return { drafts: saved.map((d, i) => (i === firstSlot && d.length < DECK_SIZE ? fillSlot(saved, i, d) : d)) };
  });
  const [drafts, setDrafts] = useState<Card[][]>(initial.drafts);
  const [visited] = useState(() => new Set([firstSlot]));
  const deck = drafts[slot];
  const caps = capsOf(slot);
  const others = othersOf(drafts, slot);
  const setDeck = (next: Card[] | ((d: Card[]) => Card[])) =>
    setDrafts((all) => all.map((d, i) => (i === slot ? (typeof next === 'function' ? next(d) : next) : d)));

  // salvataggio automatico: poco dopo ogni modifica e quando si lascia la pagina
  const pending = useRef<{ decks: string[][]; active: number } | null>(null);
  const pendingRanked = useRef<{ decks: string[][]; active: number } | null>(null);
  const lastSaved = useRef(
    JSON.stringify([
      Array.from({ length: DECK_SLOTS }, (_, i) => savedDeck(progress, i).map((c) => c.id)),
      activeSlot(progress),
      Array.from({ length: RANKED_SLOTS }, (_, i) => savedRankedDeck(progress, i).map((c) => c.id)),
      rankedActiveSlot(progress),
    ]),
  );
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const flush = () => {
    const p = pending.current, r = pendingRanked.current;
    pending.current = null;
    pendingRanked.current = null;
    if (!p || !r || !saveRef.current) return;
    const key = JSON.stringify([p.decks, p.active, r.decks, r.active]);
    if (key === lastSaved.current) return;
    lastSaved.current = key;
    saveRef.current(p.decks, p.active, r.decks, r.active);
  };
  useEffect(() => {
    if (themed) return;
    pending.current = { decks: drafts.slice(0, DECK_SLOTS).map((d) => d.map((c) => c.id)), active: classicActive };
    pendingRanked.current = { decks: drafts.slice(DECK_SLOTS).map((d) => d.map((c) => c.id)), active: rankedActive };
    const id = setTimeout(flush, 700);
    return () => clearTimeout(id);
  }, [drafts, classicActive, rankedActive]);
  useEffect(() => () => flush(), []);

  function openSlot(i: number) {
    if (i === slot) return;
    if (!visited.has(i)) {
      visited.add(i);
      if (drafts[i].length < DECK_SIZE) {
        setDrafts((all) => all.map((d, j) => (j === i ? fillSlot(all, j, d) : d)));
      }
    }
    setSlot(i);
    if (isRanked(i)) setRankedActive(i - DECK_SLOTS);
    else setClassicActive(i);
  }
  const [query, setQuery] = useState('');
  const [rarityF, setRarityF] = useState<Rarity | 'tutte'>('tutte');
  // ordine della lista: rarità (poi overall), overall o una metrica (dal valore migliore)
  const [sortBy, setSortBy] = useState<'rarity' | 'ovr' | StatKey>('rarity');
  const [view, setViewRaw] = useState<View>(savedView);
  const setView = (v: View) => {
    setViewRaw(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* niente memoria: va bene lo stesso */
    }
  };
  const problems = [...deckProblems(deck, mode, caps), ...(themed || isRanked(slot) ? [] : decksProblems(drafts.slice(0, DECK_SLOTS), slot))];
  const refill = (d: Card[]) =>
    themed ? fillDeck(usable, d, mode, Math.random, false, [], false, maxOro) : autoFillDeck(progress, d, Math.random, others, caps);
  // completa con le card dalla valutazione più alta, sempre nei limiti di rarità
  const fillBest = (d: Card[]) => fillDeck(usable, d, mode, Math.random, true, others, false, caps);
  const blockOf = (c: Card) => addBlock(deck, c, mode, others, caps);

  // ordina per rarità (dalla più rara) o per una metrica (dal valore migliore)
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const cards = usable.filter(
      (c) =>
        (!q || `${c.driver.name} ${c.team.name}`.toLowerCase().includes(q)) &&
        (rarityF === 'tutte' || c.rarity === rarityF),
    );
    const byName = (a: Card, b: Card) => a.driver.lastName.localeCompare(b.driver.lastName) || a.firstYear - b.firstYear;
    if (sortBy === 'ovr') return cards.sort((a, b) => b.ovr - a.ovr || byName(a, b));
    if (sortBy !== 'rarity') {
      const def = STATS.find((st) => st.key === sortBy)!;
      const dir = def.lowerWins ? 1 : -1;
      return cards.sort((a, b) => dir * (a.stats[sortBy] - b.stats[sortBy]) || b.ovr - a.ovr || byName(a, b));
    }
    // dalla card più rara, poi per valutazione
    return cards.sort((a, b) => RARITY_RANK[b.rarity] - RARITY_RANK[a.rarity] || b.ovr - a.ovr || byName(a, b));
  }, [usable, query, rarityF, sortBy]);
  const listKey = `${view}|${query}|${rarityF}|${sortBy}`;
  const { limit: loaded, sentinel } = useProgressive(rows.length, 48, listKey);
  // all'inizio si vedono solo le prime card dell'ordinamento scelto: con tante card non si scorre all'infinito
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setShowAll(false), [listKey]);
  const limit = showAll ? loaded : Math.min(SHOW_FIRST, rows.length);
  const deckRef = useRef<HTMLDivElement>(null);
  const moreButton =
    !showAll && rows.length > SHOW_FIRST ? (
      <button className="btn ghost block show-all" onClick={() => setShowAll(true)}>
        {t('deck_showAll', { a: SHOW_FIRST, n: rows.length })}
      </button>
    ) : null;
  // rarità presenti tra le card utilizzabili, con quante ne hai
  const rarityCounts = useMemo(() => {
    const n = new Map<Rarity, number>();
    for (const c of usable) n.set(c.rarity, (n.get(c.rarity) ?? 0) + 1);
    return [...n].sort((a, b) => RARITY_RANK[b[0]] - RARITY_RANK[a[0]]);
  }, [usable]);

  const toggle = (c: Card) =>
    setDeck((d) => (d.some((x) => x.id === c.id) ? d.filter((x) => x.id !== c.id) : !addBlock(d, c, mode, others, caps) ? [...d, c] : d));

  // per ogni metrica, il valore migliore presente nel mazzo: aiuta a vedere i punti deboli
  const bestInDeck = (key: StatKey) => {
    if (!deck.length) return null;
    const def = STATS.find((s) => s.key === key)!;
    const vals = deck.map((c) => c.stats[key]);
    return def.lowerWins ? Math.min(...vals) : Math.max(...vals);
  };

  const jollies = JOLLY_KINDS.map((k) => [k, boostsOf(progress, k)] as const).filter(([, n]) => n > 0);

  return (
    <div className="screen builder">
      <header className="screen-head">
        {onBack && (
          <button className="icon-btn" onClick={onBack} aria-label={t('back')}>
            <ArrowLeft size={22} />
          </button>
        )}
        <h2>{title ?? t('nav_decks')}</h2>
        <HelpButton items={['tut_deck_1', 'tut_deck_2', 'tut_deck_3', 'tut_deck_4', 'tut_deck_5']} params={{ n: MIN_DIFFERENT }} />
      </header>
      {!themed && (
        <div className="deck-tabs" role="tablist" aria-label={t('deck_slots')}>
          {drafts.map((d, i) => {
            const ok =
              d.length === DECK_SIZE &&
              !deckProblems(d, CLASSIC, capsOf(i)).length &&
              (isRanked(i) || !decksProblems(drafts.slice(0, DECK_SLOTS), i).length);
            return (
              <button
                key={i}
                role="tab"
                aria-selected={i === slot}
                className={`${i === slot ? 'on' : ''} ${isRanked(i) ? 'dt-ranked' : ''} ${i === DECK_SLOTS ? 'dt-first-ranked' : ''}`}
                onClick={() => openSlot(i)}
                title={isRanked(i) ? t('db_rankedTab') : undefined}
              >
                <span className="dt-num">
                  {isRanked(i) && <Trophy size={12} />}
                  {i + 1}
                  {ok && <Check size={12} />}
                </span>
                {avgOvr(d) !== null && (
                  <small className="dt-ovr">
                    <Gauge size={11} /> {avgOvr(d)}
                  </small>
                )}
              </button>
            );
          })}
        </div>
      )}
      {banner && <p className="daily-banner">{banner}</p>}

      <div className="deck-bar" ref={deckRef}>
        <div className="deck-count">
          <b className={deck.length === DECK_SIZE ? 'ok' : ''}>
            {deck.length}/{DECK_SIZE}
          </b>
          {mode.kind !== 'rarity' && (
            <div className="deck-limits">
              <small className="limits-label">{t('deck_limitsLabel')}</small>
              {rarityCaps(deck, caps).map(([r, n]) => {
              const used = deck.filter((c) => c.rarity === r).length;
              return (
                <span key={r} className={`limit ${used > n ? 'over' : ''}`} title={t('deck_maxRarity', { n, r: rarityLabel(r) })}>
                  <span className={`dot rarity-${r}`} /> {used}/{n}
                </span>
              );
              })}
            </div>
          )}
          {/* mazzi 4 e 5: solo Ranked, con i limiti del campionato */}
          {isRanked(slot) && (
            <small className="deck-ranked ok">
              🏆 {t('db_rankedOnly', { league: leagueName(league, t) })}
              {LEAGUE_MAX_TOP[league] === 0 && <> · {t('rk_noTop')}</>}
            </small>
          )}
        </div>
        <div className="deck-cards">
          {Array.from({ length: DECK_SIZE }, (_, i) => {
            const c = deck[i];
            return c ? (
              <div key={c.id} className={`mini ${c.driver.name.length > 11 ? 'long' : ''}`}>
                <CardView card={c} size="sm" onClick={() => toggle(c)} />
                <button className="remove" onClick={() => toggle(c)} aria-label={t('deck_remove', { name: c.driver.name })}>
                  <X size={14} />
                </button>
              </div>
            ) : (
              <div key={`empty-${i}`} className="empty" title={t('deck_emptySlot')}>
                {i + 1}
              </div>
            );
          })}
          {/* ottavo posto: i jolly di gara che hai (vuoto se non ne hai) */}
          <button type="button" className={`deck-jolly ${jollies.length ? '' : 'none'}`} title={t('rj_title')} onClick={onShopJolly} disabled={!onShopJolly}>
            {jollies.map(([k, n]) => (
              <span key={k} className={`dj-item rj-${k}`}>
                <b>{k === 'drs' ? 'DRS' : 'SC'}</b>
                <small>×{n}</small>
              </span>
            ))}
            {!jollies.length && onShopJolly && <Plus size={20} className="dj-plus" />}
            <small className="dj-label">{t('deck_jolly')}</small>
          </button>
        </div>
        {/* come l'elisir medio di Clash Royale: la forza del mazzo in un numero */}
        <div className="deck-power">
          <span>{t('deck_power')}</span>
          <b className="dp-gem">
            <Gauge size={15} /> {avgOvr(deck) ?? '–'}
          </b>
        </div>
        {problems.length > 0 && deck.length > 0 && <p className="problems">{problems.join(' ')}</p>}
        <div className="actions start">
          <button className="btn ghost" onClick={() => setDeck(refill(deck))} disabled={deck.length >= DECK_SIZE}>
            <Dices size={16} /> {t('deck_fill')}
          </button>
          <button className="btn ghost" onClick={() => setDeck(fillBest(deck))} disabled={deck.length >= DECK_SIZE}>
            <Sparkles size={16} /> {t('deck_fillBest')}
          </button>
          <button className="btn ghost" onClick={() => setDeck([])} disabled={!deck.length}>
            <Trash2 size={16} /> {t('deck_clear')}
          </button>
          {onPlay && (
            <button className="btn primary big grow" onClick={() => onPlay(deck)} disabled={problems.length > 0}>
              <Play size={18} fill="currentColor" /> {t('home_play')}
            </button>
          )}
        </div>
      </div>

      {/* strumenti della lista, sempre a portata mentre scorri: mazzo, ricerca, ordinamento e filtri */}
      <div className="pick-tools">
        <div className="pt-row">
          <button className={`pt-deck ${deck.length === DECK_SIZE ? 'ok' : ''}`} onClick={() => deckRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
            <b>
              {deck.length}/{DECK_SIZE}
            </b>
            {avgOvr(deck) !== null && (
              <small>
                <Gauge size={11} /> {avgOvr(deck)}
              </small>
            )}
          </button>
          <label className="search pick-search">
            <Search size={16} />
            <input type="search" placeholder={t('col_search')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="view-toggle" role="group">
            <button className={view === 'cards' ? 'on' : ''} onClick={() => setView('cards')} aria-label={t('deck_viewCards')} title={t('deck_viewCards')}>
              <LayoutGrid size={18} />
            </button>
            <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')} aria-label={t('deck_viewTable')} title={t('deck_viewTable')}>
              <List size={18} />
            </button>
          </div>
        </div>
        <div className="chips pick-filters">
          <label className="col-sort pick-sort">
            <ArrowDownUp size={14} />
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} aria-label={t('col_sort')}>
              <option value="rarity">{t('col_sortRarity')}</option>
              <option value="ovr">{t('col_sortOvr')}</option>
              {STATS.map((st) => (
                <option key={st.key} value={st.key}>
                  {statLabel(st.key)}
                </option>
              ))}
            </select>
          </label>
          {rarityCounts.map(([r, n]) => (
            <button
              key={r}
              className={`chip ${rarityF === r ? 'on' : ''}`}
              onClick={() => setRarityF(rarityF === r ? 'tutte' : r)}
              title={rarityLabel(r)}
              aria-label={`${rarityLabel(r)} ${n}`}
            >
              <span className={`dot rarity-${r}`} /> <small>{n}</small>
            </button>
          ))}
        </div>
      </div>
      {view === 'table' ? (
        <>
          {/* lista: le 7 statistiche di ogni card, colorate dal debole (rosso) al forte (verde);
              ▲ = migliorerebbe il valore migliore del mazzo in quella statistica */}
          <div className="band-legend">
            <small>{t('band_low10')}</small>
            <span className="band-strip" aria-hidden>
              {Array.from({ length: 10 }, (_, d) => (
                <i key={d} style={decileStyle(d)} />
              ))}
            </span>
            <small>{t('band_top10')}</small>
          </div>
          <ul className="stat-list">
            {rows.slice(0, limit).map((c) => {
              const selected = deck.some((x) => x.id === c.id);
              const block = selected ? null : blockOf(c);
              const blocked = !!block;
              return (
                <li
                  key={c.id}
                  className={`stat-row ${selected ? 'in-deck' : ''} ${blocked ? 'blocked' : ''}`}
                  onClick={() => !blocked && toggle(c)}
                  aria-selected={selected}
                >
                  <div className="sr-head">
                    <span className={`pick-mark ${selected ? 'on' : ''}`}>
                      {selected ? <Check size={12} /> : blocked ? '–' : <Plus size={12} />}
                    </span>
                    <span className={`dot rarity-${c.rarity}`} />
                    <span className="nm">
                      <b>{c.driver.name}</b>
                      <small>
                        {c.kind === 'career' ? `★ ${c.period}` : `${c.team.name} · ${c.period}`}
                        {block && block !== 'full' ? ` · ${t(BLOCK_LABEL[block])}` : ''}
                      </small>
                    </span>
                    <span className="sr-ovr">{c.ovr}</span>
                  </div>
                  <div className="sr-stats">
                    {STATS.map((st) => {
                      const v = c.stats[st.key];
                      const best = bestInDeck(st.key);
                      const up = !selected && best !== null && (st.lowerWins ? v < best : v > best);
                      return (
                        <span
                          key={st.key}
                          className={`sr-stat ${sortBy === st.key ? 'sorted' : ''}`}
                          style={decileStyle(decileOf(st.key, v))}
                          title={statLabel(st.key)}
                        >
                          <small>{statShort(st.key)}</small>
                          <b>
                            {formatStat(st, v)}
                            {up && <i className="sr-up">▲</i>}
                          </b>
                        </span>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
          {showAll && limit < rows.length && <div ref={sentinel} className="grid-sentinel" />}
          {moreButton}
        </>
      ) : (
        <div className="pick-grid compact">
          {rows.slice(0, limit).map((c) => {
            const selected = deck.some((x) => x.id === c.id);
            const block = selected ? null : blockOf(c);
            const blocked = !!block;
            return (
              <div key={c.id} className={`${selected ? 'in-deck' : ''} ${blocked ? 'blocked' : ''}`}>
                <FlipCard
                  card={c}
                  badge={
                    selected ? (
                      <span className="pick-badge">{t('deck_inDeck')}</span>
                    ) : block && block !== 'full' ? (
                      <span className="pick-badge blocked-badge">{t(BLOCK_LABEL[block])}</span>
                    ) : undefined
                  }
                  action={
                    <button
                      className={`btn ${selected ? 'ghost' : 'primary'}`}
                      onClick={() => toggle(c)}
                      disabled={blocked}
                      title={block ? t(BLOCK_LABEL[block]) : undefined}
                    >
                      {selected ? <Minus size={14} /> : <Plus size={14} />}{' '}
                      {selected
                        ? t('deck_takeOut')
                        : block
                        ? t(BLOCK_LABEL[block])
                        : t('deck_add')}
                    </button>
                  }
                />
              </div>
            );
          })}
          {showAll && limit < rows.length && <div ref={sentinel} className="grid-sentinel" />}
        </div>
      )}
      {view !== 'table' && moreButton}
    </div>
  );
}
