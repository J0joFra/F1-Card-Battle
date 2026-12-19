import { Gift, Trophy, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { coin } from '../lib/season';
import { EVENT_CREDITS, EVENT_MAX, EVENT_MS, EVENT_PACKS } from '../game/news';
import { InviteFriend } from './Ranked';

/*
 * Popup "Novità": grazie per i 1.000 download, le novità del gioco e l'evento inviti di 7 giorni
 * (parte quando si chiude il popup: lo segna il server con news_seen).
 */
interface Props {
  onClose: () => void;
  onRanked: () => void; // "Gioca la Ranked"
}

export function NewsPopup({ onClose, onRanked }: Props) {
  const { t } = useI18n();
  const days = EVENT_MS / (24 * 3_600_000);
  const items = ['nw_ranked', 'nw_top', 'nw_trade', 'nw_strategy', 'nw_deck'] as const;
  return (
    <div className="overlay modal-backdrop news-backdrop">
      <div className="modal pop news" role="dialog" aria-modal="true">
        <button className="icon-btn news-x" onClick={onClose} aria-label={t('close')}>
          <X size={20} />
        </button>
        <div className="news-hero">
          <span className="news-1k">1K</span>
          <h2>{t('nw_title')}</h2>
          <p>{t('nw_thanks')}</p>
        </div>
        <section className="news-event">
          <b>
            <Gift size={17} /> {t('nw_eventTitle', { d: days })}
          </b>
          <p>{t('nw_eventDesc', { c: EVENT_CREDITS, p: EVENT_PACKS, coin: coin(), max: EVENT_MAX })}</p>
          <InviteFriend compact />
        </section>
        <section className="news-list">
          <b>{t('nw_whatsNew')}</b>
          <ul>
            {items.map((k) => (
              <li key={k}>{t(k)}</li>
            ))}
          </ul>
        </section>
        <button
          className="btn primary big block"
          onClick={() => {
            onClose();
            onRanked();
          }}
        >
          <Trophy size={18} /> {t('nw_play')}
        </button>
        <p className="muted small news-foot">{t('nw_seeYou')}</p>
      </div>
    </div>
  );
}
