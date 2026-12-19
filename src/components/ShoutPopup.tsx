import { Star, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { storeUrl } from '../lib/shareCard';
import type { PlayerTagId } from '../server/actions';
import { PlayerTag } from './Ranked';

/*
 * Messaggio personale dello sviluppatore a qualche giocatore speciale: compare una volta sola entrando in
 * Ranked (lo segna il server con shout_seen) e presenta l'etichetta che da ora ha accanto al nome.
 */
const SHOUTS: Partial<Record<PlayerTagId, { title: string; body: string[]; tagLine: string }>> = {
  pro: {
    title: 'Complimenti, campione! 🏆',
    body: [
      'Volevo farti i complimenti per la tua determinazione: dai primi giorni mi hai dato filo da torcere 😉',
      'Ti confesso che diversi bug li ho scovati proprio guardando le tue partite. Grazie!',
    ],
    tagLine: 'Per questo, solo tu avrai nella top 100 l’etichetta',
  },
  unpacker: {
    title: 'Grazie per la tua fedeltà! 📦',
    body: [
      'Volevo farti i complimenti: quasi tutti i giorni ti ho visto spacchettare e giocare un sacco.',
      'Giocatori come te fanno crescere Driver Clash. Grazie!',
    ],
    tagLine: 'Per questo, da oggi accanto al tuo nome avrai l’etichetta',
  },
};

export const hasShout = (tag: PlayerTagId | null | undefined): tag is PlayerTagId => !!tag && !!SHOUTS[tag];

interface Props {
  tag: PlayerTagId;
  name: string | null;
  onClose: () => void;
}

export function ShoutPopup({ tag, name, onClose }: Props) {
  const { t } = useI18n();
  const s = SHOUTS[tag];
  if (!s) return null;
  return (
    <div className="overlay modal-backdrop news-backdrop">
      <div className="modal pop news shout" role="dialog" aria-modal="true">
        <button className="icon-btn news-x" onClick={onClose} aria-label={t('close')}>
          <X size={20} />
        </button>
        <div className="news-hero">
          <span className="shout-from">💬 Messaggio dallo sviluppatore</span>
          <h2>{s.title}</h2>
        </div>
        <div className="shout-body">
          {name && <p>Ciao {name},</p>}
          {s.body.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        <div className="shout-tag">
          <small>{s.tagLine}</small>
          <PlayerTag tag={tag} full />
        </div>
        <p className="shout-review">Se ti va, lasciami una recensione: per me vale tantissimo! 🙏</p>
        <a className="btn primary block" href={storeUrl()} target="_blank" rel="noopener noreferrer" onClick={onClose}>
          <Star size={18} /> Lascia una recensione
        </a>
        <button className="btn ghost block" onClick={onClose}>
          Grazie, ci vediamo in pista! 🏁
        </button>
        <small className="shout-sign">— Big Eis, sviluppatore di Driver Clash</small>
      </div>
    </div>
  );
}
