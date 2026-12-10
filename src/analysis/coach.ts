import { K_CHAR, K_MISSED_SPACE, K_SKIPPED_SPACE, type SessionRecord } from '../types';
import { mixups, slips } from './mixups';
import { median } from './weakness';

export interface Tip {
  kind: 'slow-down' | 'speed-up' | 'rushed' | 'order' | 'space' | 'mixup';
  text: string;
}

const isNormal = (s: SessionRecord) => s.mode.kind !== 'drill' && !s.abandoned;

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

  if (r.acc < 95) {
    tips.push({
      kind: 'slow-down',
      text: `Slow down: ${acc} % accuracy. Below about 97 % you mostly practise the mistakes. Type the next test a notch slower, until it feels almost too easy.`,
    });
  } else if (r.acc < 97 && r.wpm > usualWpm * 1.08) {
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
  const pairs = new Map<string, number>();
  for (const [a, b] of sl.confusions) pairs.set(a + b, (pairs.get(a + b) ?? 0) + 1);
  const top = [...pairs].filter(([ab]) => known.has([...ab].sort().join(''))).sort((x, y) => y[1] - x[1])[0];
  if (top && top[1] >= 2) {
    const [want, got] = [...top[0]];
    tips.push({
      kind: 'mixup',
      text: `You typed “${got}” for “${want}” ${top[1]}× in this test. The Mix-ups drill in Practice targets exactly that pair.`,
    });
  }
  return tips.slice(0, max);
}
