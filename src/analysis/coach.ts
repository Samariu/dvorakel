import { K_CHAR, K_MISSED_SPACE, K_SKIPPED_SPACE, K_SPACE, type Keystroke, type SessionRecord } from '../types';
import { mixups, slips } from './mixups';
import { median } from './weakness';

export interface Tip {
  kind: 'unsure' | 'slow-down' | 'speed-up' | 'rushed' | 'order' | 'space' | 'mixup';
  text: string;
}

const isNormal = (s: SessionRecord) => s.mode.kind !== 'drill' && !s.abandoned;

export interface MistakePace {
  /** Mistakes that directly followed a correct key. */
  total: number;
  /** Those that came slower than your median correct key in this test: hesitation, not haste. */
  hesitant: number;
  /** Letters missed at least twice, most often first. */
  letters: [string, number][];
}

/** Were the mistakes of a test made in a hurry, or on keys you had to think about? */
export function mistakePace(s: SessionRecord): MistakePace {
  const want = (k: Keystroke) => s.words[k[1]]?.[k[2]];
  const good = (k: Keystroke) => k[3] === K_SPACE || (k[3] === K_CHAR && want(k) === k[4]);
  const right: number[] = [];
  const wrong: number[] = [];
  const missed = new Map<string, number>();
  for (let i = 1; i < s.ks.length; i++) {
    const [prev, k] = [s.ks[i - 1], s.ks[i]];
    if (!good(prev)) continue;
    if (good(k)) right.push(k[0] - prev[0]);
    else if (k[3] === K_CHAR || k[3] === K_MISSED_SPACE) {
      wrong.push(k[0] - prev[0]);
      const letter = k[3] === K_CHAR ? want(k)?.toLowerCase() : undefined;
      if (letter) missed.set(letter, (missed.get(letter) ?? 0) + 1);
    }
  }
  const typical = median(right);
  return {
    total: wrong.length,
    hesitant: wrong.filter((ms) => ms > typical).length,
    letters: [...missed].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]),
  };
}

/**
 * A few short hints after a normal test: what to change in the next one. Rules
 * of thumb, not science (see README): the accuracy band of 97–98 % is the usual
 * advice for building speed without training errors. At most `max` tips, most
 * important first.
 */
export function coachTips(r: SessionRecord, history: SessionRecord[], max = 2): Tip[] {
  if (!isNormal(r)) return [];
  const prev = history
    .filter((s) => isNormal(s) && s.lang === r.lang && s.startedAt < r.startedAt)
    .sort((a, b) => a.startedAt - b.startedAt)
    .slice(-20);
  const tips: Tip[] = [];
  const acc = Math.round(r.acc * 10) / 10;
  const usualWpm = prev.length >= 5 ? median(prev.map((s) => s.wpm)) : NaN;

  // "Slow down" only helps against haste. Mistakes on keys you hesitated on
  // mean the key isn't automatic yet, and those need practice instead.
  const pace = mistakePace(r);
  const unsure = pace.total >= 4 && pace.hesitant >= pace.total * 0.6;
  if (r.acc < 95 && unsure) {
    const top = pace.letters.slice(0, 3).map(([l, n]) => `${l} (${n}×)`);
    tips.push({
      kind: 'unsure',
      text: `${acc} % accuracy, but not from rushing: ${pace.hesitant} of ${pace.total} mistakes came after a hesitation, so the key wasn't automatic yet.${top.length ? ` Most missed: ${top.join(', ')}.` : ''} Before such a letter, picture the finger first, then press once.`,
    });
  } else if (r.acc < 95) {
    tips.push({
      kind: 'slow-down',
      text: `Slow down: ${acc} % accuracy, and many mistakes came on fast keys. Type the next test a notch slower, until it feels almost too easy.`,
    });
  } else if (r.acc < 97 && !unsure && r.wpm > usualWpm * 1.08) {
    tips.push({
      kind: 'rushed',
      text: `Faster than usual (${Math.round(r.wpm)} vs ${Math.round(usualWpm)} wpm), but at ${acc} % accuracy. The pace ran ahead of your fingers: keep it, but only once it is clean.`,
    });
  } else {
    const last = [...prev.slice(-9), r];
    if (r.acc >= 98.5 && last.length >= 10 && median(last.map((s) => s.acc)) >= 98) {
      tips.push({
        kind: 'speed-up',
        text: `Speed up: ${acc} %, and around 98 % or more for your last ${last.length} tests. Push the pace a little; a few more mistakes are fine while you stretch.`,
      });
    }
  }

  const sl = slips(r);
  const wrong = sl.orderSlips + sl.confusions.length;
  if (sl.orderSlips >= 3 && sl.orderSlips >= wrong * 0.4) {
    tips.push({
      kind: 'order',
      text: `${sl.orderSlips} letters came too early (like “teh”): your fingers run ahead of each other. An even rhythm beats bursts; slow down on the long words.`,
    });
  }

  let missed = 0;
  let early = 0;
  for (const [, w, c, kind, ch] of r.ks) {
    if (kind === K_MISSED_SPACE || kind === K_SKIPPED_SPACE) missed++;
    else if (kind === K_CHAR && ch === ' ' && c < (r.words[w]?.length ?? 0)) early++;
  }
  if (missed + early >= 3) {
    const what =
      early > missed
        ? `${early}× space before the word was finished: let the thumb wait for the last letter`
        : `${missed}× no space between words: the thumb belongs to the word; end each word with the space as one move`;
    tips.push({ kind: 'space', text: `${what}.` });
  }

  // Only pairs that also show up in the Mix-ups card, so the hint leads somewhere.
  const known = new Set(mixups([...history.filter((s) => s.startedAt < r.startedAt), r], r.lang).slice(0, 6).map((m) => m.key));
  // Counted in both directions, so it names the pair the repeat round contrasts.
  const pairs = new Map<string, number>();
  for (const c of sl.confusions) {
    const key = [...c].sort().join('');
    if (known.has(key)) pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
  const top = [...pairs].sort((x, y) => y[1] - x[1])[0];
  if (top && top[1] >= 2) {
    const [a, b] = [...top[0]];
    tips.push({
      kind: 'mixup',
      text: `You mixed up ${a} and ${b} ${top[1]}× in this test. The repeat round contrasts the two; for more, use the Mix-ups drill in Practice.`,
    });
  }
  return tips.slice(0, max);
}
