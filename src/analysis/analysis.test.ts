import { describe, expect, it } from 'vitest';
import { TypingSession } from '../engine/session';
import { computeResult } from '../engine/metrics';
import type { SessionRecord } from '../types';
import { extract, wordCore } from './extract';
import { rankWeaknesses, weaknessReport, aggregate, weightedMedian } from './weakness';
import { candidatesFor, drillWords, mistakeItems, repeatWords } from './drills';
import { countFrequencies } from './frequency';

/** Type `text` against `words`; `slow` maps a char to an extra delay before it. */
function play(words: string[], text: string, slow: Record<string, number> = {}, dt = 150) {
  const s = new TypingSession(words);
  let t = 1000;
  for (const ch of text) {
    t += dt + (slow[ch] ?? 0);
    if (ch === '\b') s.backspace(t);
    else s.typeChar(ch, t);
  }
  return s;
}

function record(s: TypingSession, startedAt = 0): SessionRecord {
  return {
    ...computeResult(s.words, s.typed, s.ks, s.elapsedMs(0), false),
    startedAt,
    dateKey: '2026-01-01',
    lang: 'de',
    mode: { kind: 'words', count: s.words.length },
    punctuation: false,
    numbers: false,
    noBackspace: false,
    words: s.reachedWords(),
    typed: s.typed,
    ks: s.ks,
  };
}

describe('extract', () => {
  it('collects bigram/trigram latencies only in flow', () => {
    const s = play(['schön', 'aber'], 'schön aber', { 'ö': 400 });
    const ex = extract(s.words, s.typed, s.ks);
    const oe = ex.bigrams.find((b) => b.key === 'hö');
    expect(oe?.ms).toBe(550);
    expect(ex.bigrams.find((b) => b.key === 'sc')?.ms).toBe(150);
    expect(ex.trigrams.map((t) => t.key)).toContain('chö');
    // First char of the first word has no previous keystroke → untimed.
    expect(ex.chars[0]).toEqual({ key: 's', ms: undefined, err: false });
    expect(ex.words.map((w) => w.key)).toEqual(['schön', 'aber']);
  });

  it('attributes errors to the expected character, first attempt only', () => {
    const s = play(['groß'], 'grox\bß');
    const ex = extract(s.words, s.typed, s.ks);
    const sz = ex.chars.filter((c) => c.key === 'ß');
    expect(sz).toEqual([{ key: 'ß', ms: undefined, err: true }]);
    expect(ex.bigrams.find((b) => b.key === 'oß')?.err).toBe(true);
    expect(ex.words[0].err).toBe(true);
  });

  it('strips punctuation from word keys', () => {
    expect(wordCore('"Haus,"')).toBe('Haus');
    expect(wordCore('42')).toBe('');
  });
});

describe('weakness ranking', () => {
  it('ranks a consistently slow character first', () => {
    const sessions: SessionRecord[] = [];
    for (let i = 0; i < 6; i++) {
      const words = ['müde', 'früh', 'grün', 'ruhe', 'brauchen'];
      const s = play(words, words.join(' '), { 'ü': 600 });
      sessions.push(record(s, i));
    }
    const r = weaknessReport(sessions);
    expect(r.chars[0].key).toBe('ü');
    expect(r.chars[0].slowness).toBeGreaterThan(2);
  });

  it('respects minimum sample counts', () => {
    const s = play(['ab'], 'ab');
    const { agg } = aggregate([record(s)]);
    expect(rankWeaknesses(agg.bigrams, 'bigrams')).toEqual([]);
  });

  it('weighs recent sessions more', () => {
    const old = play(['ab', 'ab'], 'ab ab', { b: 800 });
    const recent = play(['ab', 'ab'], 'ab ab');
    const { agg } = aggregate([record(old, 1), record(recent, 2)]);
    const st = agg.bigrams.get('ab')!;
    const mean = st.msSum / st.msN;
    expect(mean).toBeLessThan((150 + 950) / 2);
  });

  it('uses abandoned sessions but does not let them age older data', () => {
    const old = play(['ab', 'ab'], 'ab ab', { b: 800 });
    const quit = play(['ab', 'ab'], 'ab');
    const plain = aggregate([record(old, 1)]).agg.bigrams.get('ab')!;
    const many = Array.from({ length: 50 }, (_, i) => ({ ...record(quit, 10 + i), abandoned: true }));
    const info = aggregate([record(old, 1), ...many]);
    expect(info.sessions).toBe(51);
    expect(info.abandoned).toBe(50);
    // The completed session is the newest completed one: full weight despite 50 newer abandoned ones.
    expect(info.agg.bigrams.get('ab')!.n).toBeCloseTo(plain.n + 50, 5);
  });
});

describe('real cost ranking', () => {
  it('ignores drills', () => {
    const slow = play(['ab', 'ab'], 'ab ab', { b: 800 });
    const drill = { ...record(slow, 2), mode: { kind: 'drill' as const, label: 'x', targets: [] } };
    const info = aggregate([record(play(['ab', 'ab'], 'ab ab'), 1), drill]);
    expect(info.sessions).toBe(1);
    expect(info.agg.bigrams.get('ab')!.msSum / info.agg.bigrams.get('ab')!.msN).toBe(150);
  });

  it('ranks an equally slow but more frequent item first', () => {
    const sessions = Array.from({ length: 6 }, (_, i) =>
      record(play(['xa', 'yb', 'cd', 'ef', 'gh'], 'xa yb cd ef gh', { a: 300, b: 300 }), i),
    );
    const { agg } = aggregate(sessions);
    const freq = (k: string) => (k === 'yb' ? 20 : 1);
    const ranked = rankWeaknesses(agg.bigrams, 'bigrams', freq);
    expect(ranked.map((w) => w.key).slice(0, 2)).toEqual(['yb', 'xa']);
    expect(ranked[0].cost).toBeCloseTo(20 * ranked[1].cost, 5);
  });

  it('counts frequencies per 1000 characters with the analysis keys', () => {
    const f = countFrequencies(['The cat sat.']);
    // 12 characters: "the cat sat."
    expect(f.words.get('sat')).toBeCloseTo(1000 / 12, 5);
    expect(f.bigrams.get('th')).toBeCloseTo(1000 / 12, 5);
    expect(f.transitions.get('e c')).toBeCloseTo(1000 / 12, 5);
    expect(f.chars.get('T')).toBeCloseTo(1000 / 12, 5);
  });
});

describe('word transitions', () => {
  it('times last letter → space → first letter', () => {
    const s = play(['the', 'cat'], 'the cat', { c: 300 });
    const ex = extract(s.words, s.typed, s.ks);
    expect(ex.transitions).toEqual([{ key: 'e c', ms: 600, err: false }]);
  });

  it('a letter instead of the space is a transition error', () => {
    const s = play(['the', 'cat', 'sat'], 'thexcat sat');
    const ex = extract(s.words, s.typed, s.ks);
    expect(ex.transitions[0]).toEqual({ key: 'e c', err: true });
    expect(ex.transitions).toHaveLength(2);
  });

  it('a forgotten space is a transition error and comes back as a word pair', () => {
    const s = play(['the', 'cat', 'sat'], 'thecat sat');
    const ex = extract(s.words, s.typed, s.ks);
    expect(ex.transitions[0]).toEqual({ key: 'e c', err: true });
    expect(mistakeItems(s.words, s.typed, s.ks)).toEqual(['the cat']);
  });

  it('drills transitions with word pairs', () => {
    const c = candidatesFor('en', { kind: 'transition', key: 'e t' });
    expect(c.length).toBeGreaterThan(10);
    for (const pair of c) {
      const [a, b] = pair.split(' ');
      expect(a.endsWith('e') && b.startsWith('t')).toBe(true);
    }
    const words = drillWords('en', [{ kind: 'transition', key: 'e t' }], 10);
    expect(words).toHaveLength(20);
    expect(words.every((w) => !w.includes(' '))).toBe(true);
  });
});

describe('drills', () => {
  it('finds real words containing a weak n-gram', () => {
    const c = candidatesFor('de', { kind: 'trigram', key: 'sch' });
    expect(c.length).toBeGreaterThan(10);
    expect(c.every((w) => w.toLowerCase().includes('sch'))).toBe(true);
  });

  it('finds words for umlauts and capitals', () => {
    expect(candidatesFor('de', { kind: 'char', key: 'ü' }).every((w) => w.includes('ü'))).toBe(true);
    expect(candidatesFor('de', { kind: 'char', key: 'Ä' }).every((w) => w.startsWith('Ä'))).toBe(true);
    expect(candidatesFor('en', { kind: 'char', key: ',' })[0]).toMatch(/,$/);
  });

  it('cycles through all targets', () => {
    const words = drillWords('en', [
      { kind: 'word', key: 'because' },
      { kind: 'bigram', key: 'th' },
    ], 20, () => 0.3);
    expect(words).toHaveLength(20);
    expect(words.filter((w) => w === 'because')).toHaveLength(10);
    expect(words.filter((w) => w.includes('th')).length).toBeGreaterThanOrEqual(10);
  });
});

describe('weightedMedian', () => {
  it('uses sample weights so rare keys do not shift the baseline', () => {
    expect(weightedMedian([[10, 1], [10, 1], [10, 1], [100, 50]])).toBe(100);
    expect(weightedMedian([])).toBe(0);
  });
});

describe('missed space (no-backspace mode)', () => {
  it('counts the gap letter against the space, not the next word', () => {
    const s = new TypingSession(['the', 'cat'], { noBackspace: true });
    let t = 1000;
    for (const ch of 'thexcat') s.typeChar(ch, (t += 150));
    const ex = extract(s.words, s.typed, s.ks);
    expect(ex.chars.map((c) => c.key).join('')).toBe('thecat');
    expect(ex.chars.every((c) => !c.err)).toBe(true);
    // First letter after the gap is not timed (no clean space before it).
    expect(ex.chars[3]).toEqual({ key: 'c', ms: undefined, err: false });
    expect(ex.words.find((w) => w.key === 'the')?.err).toBe(true);
    expect(ex.words.find((w) => w.key === 'the')?.ms).toBeCloseTo(150, 5);
  });
});

describe('repeat mistakes', () => {
  it('collects wrong words in their exact form and pairs space errors with the next word', () => {
    const s = new TypingSession(['Hello,', 'the', 'cat', 'sat.']);
    let t = 0;
    for (const ch of 'Hello. thexcat sat.') s.typeChar(ch, (t += 100));
    expect(mistakeItems(s.words, s.typed, s.ks)).toEqual(['Hello,', 'the cat']);
  });

  it('includes words whose mistake was corrected', () => {
    const s = new TypingSession(['ab', 'cd']);
    let t = 0;
    for (const ch of 'ax') s.typeChar(ch, (t += 100));
    s.backspace((t += 100));
    for (const ch of 'b cd') s.typeChar(ch, (t += 100));
    expect(mistakeItems(s.words, s.typed, s.ks)).toEqual(['ab']);
  });

  it('repeats each item 3 times, keeps pairs together and never repeats an item back to back', () => {
    for (let seed = 1; seed < 30; seed++) {
      let x = seed;
      const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
      const items = ['one', 'the cat', 'two'];
      const words = repeatWords(items, 3, rnd);
      expect(words).toHaveLength(12);
      const joined = ` ${words.join(' ')} `;
      expect(joined.split(' the cat ').length - 1).toBe(3);
      for (let i = 1; i < words.length; i++) expect(words[i]).not.toBe(words[i - 1]);
    }
  });

  it('a single mistake is simply repeated', () => {
    expect(repeatWords(['der'], 3)).toEqual(['der', 'der', 'der']);
  });
});
