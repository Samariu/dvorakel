import { describe, expect, it } from 'vitest';
import { TypingSession } from '../engine/session';
import { computeResult } from '../engine/metrics';
import type { ModeSpec, SessionRecord } from '../types';
import { drillEffects, fatigue, practiceBuckets, statKey } from './progress';

function play(words: string[], slow: Record<string, number> = {}, dt = 150) {
  const s = new TypingSession(words);
  let t = 1000;
  for (const ch of words.join(' ')) {
    t += dt + (slow[ch] ?? 0);
    s.typeChar(ch, t);
  }
  return s;
}

function rec(s: TypingSession, startedAt: number, mode: ModeSpec = { kind: 'words', count: s.words.length }): SessionRecord {
  return {
    ...computeResult(s.words, s.typed, s.ks, s.elapsedMs(0), false),
    startedAt,
    dateKey: '2026-01-01',
    lang: 'en',
    mode,
    punctuation: false,
    numbers: false,
    noBackspace: false,
    words: s.reachedWords(),
    typed: s.typed,
    ks: s.ks,
  };
}

const fake = (startedAt: number, acc: number, durationMs = 60_000, extra: Partial<SessionRecord> = {}) =>
  ({ startedAt, acc, durationMs, wpm: 40, mode: { kind: 'time', seconds: 60 }, ...extra }) as SessionRecord;

describe('drill effect', () => {
  it('compares an item relative to your average before and after its first drill', () => {
    const words = ['top', 'ozo', 'sit', 'run', 'map'];
    const before = Array.from({ length: 3 }, (_, i) => rec(play(words, { z: 450 }), i));
    const drill = rec(play(['zap']), 10, { kind: 'drill', label: 'z', targets: [{ kind: 'char', key: 'z' }] });
    const after = Array.from({ length: 3 }, (_, i) => rec(play(words, { z: 50 }), 20 + i));
    const [e] = drillEffects([...before, drill, ...after]);
    expect(e.key).toBe('z');
    expect(e.drills).toBe(1);
    expect(e.ready).toBe(false); // 'z' appears 3 times before and after, chars need 8
    const many = Array.from({ length: 10 }, (_, i) => rec(play(words, { z: 50 }), 30 + i));
    const [e2] = drillEffects([...Array.from({ length: 10 }, (_, i) => rec(play(words, { z: 450 }), i)), drill, ...many]);
    expect(e2.ready).toBe(true);
    expect(e2.before.rel!).toBeGreaterThan(e2.after.rel!);
  });

  it('measures word targets by their core, skips word pairs', () => {
    expect(statKey({ kind: 'word', key: 'Haus,' })).toEqual({ kind: 'words', key: 'Haus' });
    expect(statKey({ kind: 'word', key: 'the cat' })).toBeNull();
    expect(statKey({ kind: 'bigram', key: 'TH' })).toEqual({ kind: 'bigrams', key: 'th' });
  });
});

describe('fatigue', () => {
  const history = Array.from({ length: 20 }, (_, i) => fake(i * 86_400_000, 96));
  const sitting = (accs: number[], wpms: number[] = []) =>
    accs.map((a, i) => fake(30 * 86_400_000 + i * 90_000, a, 60_000, { wpm: wpms[i] ?? 40 }));

  it('fires when the last 3 tests of a warmed-up sitting are clearly less accurate', () => {
    expect(fatigue([...history, ...sitting([96, 95, 97, 96, 95, 96, 96, 94.5, 94, 95])])).toMatchObject({ kind: 'accuracy' });
  });

  it('fires when they are clearly slower than usual in the same kind of test', () => {
    const s = sitting([96, 96, 96, 96, 96, 96, 96, 96, 96, 96], [40, 41, 40, 39, 40, 40, 40, 36, 35, 37]);
    expect(fatigue([...history, ...s])).toMatchObject({ kind: 'speed' });
  });

  it('counts repeat rounds and drills as warm-up time', () => {
    const drills = Array.from({ length: 7 }, (_, i) =>
      fake(30 * 86_400_000 - 600_000 + i * 70_000, 96, 60_000, { mode: { kind: 'drill', label: 'x', targets: [] } }),
    );
    expect(fatigue([...history, ...sitting([96, 94, 93, 94])])).toBeNull();
    expect(fatigue([...history, ...drills, ...sitting([96, 94, 93, 94])])).toMatchObject({ kind: 'accuracy' });
  });

  it('does not fire on a cold start or a single bad test', () => {
    expect(fatigue([...history, ...sitting([90, 91, 92])])).toBeNull();
    expect(fatigue([...history, ...sitting([96, 95, 97, 96, 95, 96, 96, 96, 96, 96, 90])])).toBeNull();
  });
});

describe('practice time buckets', () => {
  it('averages tests per block of practice time; drills count as time only', () => {
    const s = [
      fake(1, 95, 10 * 60_000, { wpm: 30 }),
      fake(2, 95, 10 * 60_000, { wpm: 40, mode: { kind: 'drill', label: 'x', targets: [] } }),
      fake(3, 95, 5 * 60_000, { wpm: 50 }),
    ];
    const { sizeMin, buckets } = practiceBuckets(s);
    expect(sizeMin).toBe(15);
    expect(buckets.map((b) => b.wpm)).toEqual([30, 50]);
  });
});
