import { describe, expect, it } from 'vitest';
import { REVIEW_GAP_DAYS, REVIEW_MAX_ASKS, REVIEW_MIN_WINS, canAskReview } from './review';

const DAY = 86_400_000;

describe('richiesta di voto su Google Play', () => {
  const now = 1_800_000_000_000;
  it('non si chiede a chi ha poche vittorie', () => {
    expect(canAskReview(REVIEW_MIN_WINS - 1, { at: 0, n: 0 }, now)).toBe(false);
    expect(canAskReview(REVIEW_MIN_WINS, { at: 0, n: 0 }, now)).toBe(true);
  });
  it('al massimo una volta ogni tanti giorni', () => {
    expect(canAskReview(20, { at: now - (REVIEW_GAP_DAYS - 1) * DAY, n: 1 }, now)).toBe(false);
    expect(canAskReview(20, { at: now - REVIEW_GAP_DAYS * DAY, n: 1 }, now)).toBe(true);
  });
  it('mai più di REVIEW_MAX_ASKS volte', () => {
    expect(canAskReview(20, { at: 0, n: REVIEW_MAX_ASKS }, now)).toBe(false);
  });
});
