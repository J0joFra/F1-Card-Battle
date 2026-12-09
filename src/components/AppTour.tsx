import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Compass } from 'lucide-react';
import { useI18n, type TKey } from '../lib/i18n';
import { WINS_PER_PACK } from '../game/collection';

// Giro guidato dell'app dopo il tutorial: si apre una pagina alla volta e si illumina la sua linguetta in basso.
export type TourScreen = 'home' | 'builder' | 'collection' | 'ranked' | 'packs';
export const TOUR_STEPS: { screen: TourScreen; tab: number | null; text: TKey }[] = [
  { screen: 'home', tab: 2, text: 'tour_play' },
  { screen: 'builder', tab: 1, text: 'tour_decks' },
  { screen: 'collection', tab: 0, text: 'tour_collection' },
  { screen: 'ranked', tab: 3, text: 'tour_ranked' },
  { screen: 'packs', tab: 4, text: 'tour_shop' },
  { screen: 'home', tab: null, text: 'tour_end' },
];

interface Props {
  step: number;
  onNext: () => void;
  onClose: () => void;
}

export function AppTour({ step, onNext, onClose }: Props) {
  const { t } = useI18n();
  const s = TOUR_STEPS[step];
  const last = step === TOUR_STEPS.length - 1;
  const [rect, setRect] = useState<DOMRect | null>(null);

  // posizione della linguetta da illuminare (si ricalcola se cambia la dimensione dello schermo)
  useLayoutEffect(() => {
    const measure = () => {
      const el = s.tab === null ? null : document.querySelectorAll('.tabbar > button')[s.tab];
      setRect(el ? el.getBoundingClientRect() : null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [s.tab]);

  // la pagina appena aperta parte dall'alto
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  return createPortal(
    <div className="tour" role="dialog" aria-modal="true">
      {/* blocca i tocchi sulla pagina: si va avanti solo con i pulsanti del fumetto */}
      <div className={`tour-shade ${rect ? '' : 'full'}`} />
      {rect && (
        <div
          className="tour-hole"
          style={{ left: rect.left + 4, top: rect.top + 2, width: rect.width - 8, height: rect.height - 4 }}
          aria-hidden
        />
      )}
      <div className={`tour-bubble ${rect ? '' : 'center'}`} key={step}>
        <div className="tour-head">
          <Compass size={18} aria-hidden />
          <small>
            {step + 1}/{TOUR_STEPS.length}
          </small>
        </div>
        <p>{t(s.text, { w: WINS_PER_PACK })}</p>
        <div className="tour-actions">
          {!last && (
            <button className="btn text muted" onClick={onClose}>
              {t('ob_skip')}
            </button>
          )}
          <button className="btn primary" onClick={last ? onClose : onNext}>
            {last ? t('tour_go') : t('ob_next')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
