import { Trophy, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { coin } from '../lib/season';
import { EVENT_CREDITS, EVENT_MAX, EVENT_MS, EVENT_PACKS } from '../game/news';
import { InviteFriend } from './Ranked';

/*
 * Popup "Novità": grazie per i 1.000 download, l'evento inviti di 7 giorni (parte quando si chiude il popup:
 * lo segna il server con news_seen) e le novità in quattro riquadri.
 */
interface Props {
  onClose: () => void;
  onRanked: () => void; // "Gioca la Ranked"
}

const NEWS = [
  { icon: '🏆', key: 'nw_c_ranked' },
  { icon: '📊', key: 'nw_c_top' },
  { icon: '🔄', key: 'nw_c_trade' },
  { icon: '🧠', key: 'nw_c_strategy' },
] as const;

export function NewsPopup({ onClose, onRanked }: Props) {
  const { t } = useI18n();
  const days = EVENT_MS / (24 * 3_600_000);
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
          <span className="news-tag">{t('nw_eventTag', { d: days })}</span>
          <b className="news-big">{t('nw_eventHead')}</b>
          <div className="news-prize">
            <span>
              {coin()} +{EVENT_CREDITS}
            </span>
            <span>🎁 +{EVENT_PACKS}</span>
          </div>
          <small>{t('nw_eventSmall', { max: EVENT_MAX })}</small>
          <InviteFriend compact />
        </section>

        <div className="news-chips">
          {NEWS.map((n) => (
            <span key={n.key} className="news-chip">
              <i>{n.icon}</i> {t(n.key)}
            </span>
          ))}
        </div>
        <p className="news-soon">🃏 {t('nw_c_deck')}</p>

        <button
          className="btn primary big block"
          onClick={() => {
            onClose();
            onRanked();
          }}
        >
          <Trophy size={18} /> {t('nw_play')}
        </button>
      </div>
    </div>
  );
}
