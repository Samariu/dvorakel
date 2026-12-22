import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../types';
import { repeatWords } from './drills';
import { planRound } from './round';
import { K_CHAR, K_SPACE } from '../types';
import { dueItems, REPEAT_LABEL, stubbornItems } from './stubborn';

const NOW = 1_000 * 86_400_000;

/** A session on day `day` that typed `words`, with a wrong first attempt at the letters of the words in `wrong`. */
function sess(day: number, words: string[], wrong: string[] = [], repeat = false): SessionRecord {
  const ks: SessionRecord['ks'] = [];
  let t = 0;
  words.forEach((w, wi) => {
    [...w].forEach((ch, ci) => {
      if (ci === 0 && wrong.includes(w)) ks.push([(t += 100), wi, ci, K_CHAR, 'x'], [(t += 100), wi, ci, 2, '']);
      ks.push([(t += 100), wi, ci, K_CHAR, ch]);
    });
    ks.push([(t += 100), wi, w.length, K_SPACE, ' ']);
  });
  return {
    startedAt: NOW - (20 - day) * 86_400_000,
    dateKey: `2026-01-${String(day).padStart(2, '0')}`,
    lang: 'en',
    mode: repeat ? { kind: 'drill', label: REPEAT_LABEL, targets: [] } : { kind: 'words', count: words.length },
    words,
    typed: [...words],
    ks,
  } as unknown as SessionRecord;
}

describe('stubborn words', () => {
  const open = (s: SessionRecord[], lang: 'en' | 'de' = 'en') => [...stubbornItems(s, lang, NOW).keys()];
  const round = sess(1, ['girl', 'help', 'girl', 'help'], ['girl'], true);

  it('keeps what was still wrong after a repeat round, until clean on two later days', () => {
    expect(open([round])).toEqual(['girl']);
    expect(open([round, sess(2, ['the', 'girl'])])).toEqual(['girl']);
    expect(open([round, sess(2, ['the', 'girl']), sess(3, ['girl', 'x'])])).toEqual([]);
  });

  it('ignores a slip that was fixed by the end of the round', () => {
    const slip = sess(1, ['girl', 'help', 'girl'], [], true);
    slip.ks.unshift([10, 0, 0, K_CHAR, 'x'], [20, 0, 0, 2, '']);
    expect(open([slip])).toEqual([]);
  });

  it('counts a day once, and not the day of the mistake', () => {
    expect(open([round, sess(1, ['girl']), sess(1, ['girl']), sess(2, ['girl']), sess(2, ['girl'])])).toEqual(['girl']);
  });

  it('does not count a clean repeat round right after a mistake, but one on a later day', () => {
    const cleanRound = (day: number) => sess(day, ['girl', 'girl'], [], true);
    const s = [round, sess(2, ['a', 'girl'], ['girl']), cleanRound(2)];
    expect(open([...s, sess(3, ['girl'])])).toEqual(['girl']);
    expect(open([...s, sess(3, ['girl']), cleanRound(4)])).toEqual([]);
  });

  it('starts over after another mistake', () => {
    const s = [round, sess(2, ['girl']), sess(3, ['girl'], ['girl']), sess(4, ['girl'])];
    expect(open(s)).toEqual(['girl']);
    expect(open([...s, sess(5, ['girl'])])).toEqual([]);
  });

  it('does not count a clean repeat round as a clean session', () => {
    const round = sess(1, ['girl', 'help', 'girl', 'help'], ['girl'], true);
    const wrongAgain = sess(2, ['a', 'girl'], ['girl']);
    const cleanRound = sess(3, ['girl', 'girl', 'girl'], [], true);
    const clean1 = sess(4, ['the', 'girl']);
    expect(stubbornItems([round, wrongAgain, cleanRound, clean1], 'en', NOW)).toEqual(['girl']);
    const clean2 = sess(5, ['girl', 'x']);
    expect(stubbornItems([round, wrongAgain, cleanRound, clean1, clean2], 'en', NOW)).toEqual([]);
  });

  it('ignores mistakes outside repeat rounds, other languages and old rounds', () => {
    expect(open([sess(1, ['girl', 'a'], ['girl'])])).toEqual([]);
    expect(open([round], 'de')).toEqual([]);
    expect(open([{ ...round, startedAt: NOW - 40 * 86_400_000 }])).toEqual([]);
  });

  it('is due from the next day, the longest-waiting first', () => {
    const s = [round, sess(2, ['help', 'a'], ['help'], true), sess(3, ['road', 'a'], ['road'], true)];
    expect(dueItems(s, 'en', '2026-01-03', NOW)).toEqual(['girl', 'help']);
    expect(dueItems([...s, sess(3, ['girl'])], 'en', '2026-01-03', NOW)).toEqual(['help']);
  });
});

describe('planRound', () => {
  const history = [sess(1, ['road', 'help'], ['road'], true)];

  it('adds due words, but none that are in the test mistakes', () => {
    expect(planRound(sess(2, ['cat', 'dog'], ['cat']), history)).toMatchObject({ items: ['cat'], review: ['road'] });
    expect(planRound(sess(2, ['road', 'dog'], ['road']), history)).toMatchObject({ items: ['road'], review: [] });
  });

  it('is empty without mistakes', () => {
    expect(planRound(sess(2, ['cat', 'dog']), history)).toEqual({ items: [], review: [], mixup: null, contrast: [] });
  });

  it('contrasts letters mixed up in this test, if they are a known mix-up', () => {
    const mixed = (day: number): SessionRecord => {
      const s = sess(day, ['lost', 'dog']);
      return { ...s, ks: [[10, 0, 1, K_CHAR, 'a'], [20, 0, 1, 2, ''], ...s.ks] };
    };
    expect(planRound(mixed(2), []).contrast).toEqual([]);
    const plan = planRound(mixed(4), [mixed(2), mixed(3)], () => 0);
    expect(plan.mixup).toBe('ao');
    expect(plan.contrast).toHaveLength(2);
    for (const p of plan.contrast) {
      const [a, b] = p.split(' ');
      expect([...a].filter((c, i) => c !== b[i])).toHaveLength(1);
    }
  });

  it('types extras once and mistakes twice', () => {
    const w = repeatWords(['cat', 'dog'], 2, Math.random, ['road', 'last lost']);
    expect([...w].sort()).toEqual(['cat', 'cat', 'dog', 'dog', 'last', 'lost', 'road']);
    expect(w[w.indexOf('last') + 1]).toBe('lost');
  });
});
