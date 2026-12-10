import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../types';
import { K_CHAR, K_SPACE } from '../types';
import { mixIn, REPEAT_LABEL, stubbornItems } from './stubborn';

const NOW = 1_000 * 86_400_000;

/** A session that typed `words`, with a wrong first attempt at the letters of the words in `wrong`. */
function sess(at: number, words: string[], wrong: string[] = [], repeat = false): SessionRecord {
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
    startedAt: NOW - 86_400_000 + at,
    lang: 'en',
    mode: repeat ? { kind: 'drill', label: REPEAT_LABEL, targets: [] } : { kind: 'words', count: words.length },
    words,
    typed: [...words],
    ks,
  } as unknown as SessionRecord;
}

describe('stubborn words', () => {
  it('keeps what was still wrong after a repeat round, until typed cleanly in two later sessions', () => {
    const round = sess(1, ['girl', 'help', 'girl', 'help'], ['girl'], true);
    expect(stubbornItems([round], 'en', NOW)).toEqual(['girl']);
    const clean1 = sess(2, ['the', 'girl', 'is']);
    expect(stubbornItems([round, clean1], 'en', NOW)).toEqual(['girl']);
    const wrongAgain = sess(3, ['a', 'girl'], ['girl']);
    const clean2 = sess(4, ['girl']);
    expect(stubbornItems([round, clean1, wrongAgain, clean2], 'en', NOW)).toEqual(['girl']);
    const clean3 = sess(5, ['girl', 'x']);
    expect(stubbornItems([round, clean1, wrongAgain, clean2, clean3], 'en', NOW)).toEqual([]);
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
    expect(stubbornItems([sess(1, ['girl', 'a'], ['girl'])], 'en', NOW)).toEqual([]);
    expect(stubbornItems([sess(1, ['girl', 'a'], ['girl'], true)], 'de', NOW)).toEqual([]);
    const old = { ...sess(1, ['girl', 'a'], ['girl'], true), startedAt: NOW - 40 * 86_400_000 };
    expect(stubbornItems([old], 'en', NOW)).toEqual([]);
  });

  it('lists the newest first', () => {
    const a = sess(1, ['girl', 'a'], ['girl'], true);
    const b = sess(2, ['help', 'a'], ['help'], true);
    expect(stubbornItems([b, a], 'en', NOW)).toEqual(['help', 'girl']);
  });
});

describe('mixIn', () => {
  it('replaces about one word in eight, splitting pairs', () => {
    const words = Array.from({ length: 80 }, (_, i) => `w${i}`);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const out = mixIn(words, ['girl', 'do it'], rnd);
    const hits = out.filter((w) => w === 'girl' || w === 'do').length;
    expect(hits).toBeGreaterThanOrEqual(7);
    expect(hits).toBeLessThanOrEqual(12);
    out.forEach((w, i) => {
      if (w === 'do') expect(out[i + 1]).toBe('it');
    });
    expect(out[0]).toBe('w0');
  });

  it('leaves the words alone without items', () => {
    expect(mixIn(['a', 'b'], [])).toEqual(['a', 'b']);
  });
});
