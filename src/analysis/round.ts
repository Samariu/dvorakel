import type { Rng } from '../content/generator';
import type { SessionRecord } from '../types';
import { mistakeItems, REPEATS } from './drills';
import { contrastPairs, mixups, slips } from './mixups';
import { dueItems } from './stubborn';

/** What the round after a test consists of. */
export interface RoundPlan {
  /** Mistakes of the test, REPEATS times each. */
  items: string[];
  /** Stubborn words due today, once each. */
  review: string[];
  /** Letters mixed up in the test, e.g. "ao", or null. */
  mixup: string | null;
  /** Word pairs that contrast those letters, once each. */
  contrast: string[];
}

/** Aim for about this many mistake and review slots, so bad tests don't turn into long rounds. */
const SLOTS = 16;
const MIN_REVIEW = 2;
const MAX_REVIEW = 6;
const CONTRASTS = 2;

/**
 * Plan the round after test `r`. Review words and contrast pairs ride along
 * here, not in the tests: rounds don't count for speed and accuracy, so the
 * tests stay a fair measure. No mistakes means no round.
 */
export function planRound(r: SessionRecord, history: SessionRecord[], rnd: Rng = Math.random): RoundPlan {
  const items = mistakeItems(r.words, r.typed, r.ks);
  const plan: RoundPlan = { items, review: [], mixup: null, contrast: [] };
  if (!items.length || r.mode.kind === 'drill') return plan;
  const all = [...history.filter((s) => s.startedAt !== r.startedAt && !s.abandoned), r];

  const inMistakes = new Set(items.flatMap((i) => i.split(' ')));
  const room = Math.min(MAX_REVIEW, Math.max(MIN_REVIEW, SLOTS - items.length * REPEATS));
  plan.review = dueItems(all, r.lang, r.dateKey, r.startedAt)
    .filter((i) => !inMistakes.has(i))
    .slice(0, room);

  // Of your known mix-ups, the one that happened most often in this test.
  const here = new Map<string, number>();
  for (const c of slips(r).confusions) {
    const key = [...c].sort().join('');
    here.set(key, (here.get(key) ?? 0) + 1);
  }
  const known = mixups(all, r.lang).slice(0, 6).map((m) => m.key);
  for (const key of known.filter((k) => here.has(k)).sort((a, b) => here.get(b)! - here.get(a)!)) {
    const pairs = contrastPairs(r.lang, key);
    if (!pairs.length) continue;
    plan.mixup = key;
    while (plan.contrast.length < CONTRASTS && pairs.length) {
      plan.contrast.push(pairs.splice(Math.floor(rnd() * pairs.length), 1)[0]);
    }
    break;
  }
  return plan;
}
