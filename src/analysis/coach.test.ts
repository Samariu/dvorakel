import { describe, expect, it } from 'vitest';
import type { Keystroke, SessionRecord } from '../types';
import { K_CHAR, K_SKIPPED_SPACE, K_SPACE } from '../types';
import { coachTips, mistakePace } from './coach';
import { mixups, slips } from './mixups';

/** A session over `words`; `wrong` maps "word:pos" to the letter typed first at that position. */
function sess(at: number, words: string[], wrong: Record<string, string> = {}, extra: Partial<SessionRecord> = {}): SessionRecord {
  const ks: Keystroke[] = [];
  let t = 0;
  words.forEach((w, wi) => {
    [...w].forEach((ch, ci) => {
      const bad = wrong[`${wi}:${ci}`];
      if (bad) ks.push([(t += 100), wi, ci, K_CHAR, bad], [(t += 100), wi, ci + 1, 2, '']);
      ks.push([(t += 100), wi, ci, K_CHAR, ch]);
    });
    ks.push([(t += 100), wi, w.length, K_SPACE, ' ']);
  });
  return {
    startedAt: at,
    durationMs: 60_000,
    lang: 'en',
    mode: { kind: 'time', seconds: 60 },
    words,
    typed: [...words],
    ks,
    acc: 97,
    wpm: 40,
    ...extra,
  } as unknown as SessionRecord;
}

describe('slips and mix-ups', () => {
  it('separates letters typed too early from mixed-up letters', () => {
    const s = sess(0, ['the', 'hot'], { '0:1': 'e', '1:1': 'a' });
    const r = slips(s);
    expect(r.orderSlips).toBe(1);
    expect(r.confusions).toEqual([['o', 'a']]);
  });

  it('merges both directions of a pair', () => {
    const s = [0, 1, 2].map((i) => sess(i, ['hot', 'hat'], { '0:1': 'a', '1:1': 'o' }));
    expect(mixups(s, 'en')[0]).toMatchObject({ key: 'ao', ab: 3, ba: 3, total: 6 });
  });
});

describe('coach', () => {
  const history = Array.from({ length: 10 }, (_, i) => sess(i, ['a'], {}, { acc: 97, wpm: 40 }));

  it('says slow down below 95 %', () => {
    expect(coachTips(sess(100, ['a'], {}, { acc: 93 }), history)[0].kind).toBe('slow-down');
  });

  it('blames missing key knowledge, not haste, when mistakes follow a hesitation', () => {
    const words = ['hot', 'not', 'lot', 'got', 'the', 'and'];
    const wrong = { '0:1': 'a', '1:1': 'e', '2:1': 'a', '3:1': 'u' };
    /** Shift everything from each wrong key on by `ms`. */
    const shifted = (ms: number) => {
      const s = sess(100, words, wrong, { acc: 93 });
      let add = 0;
      s.ks = s.ks.map(([t, w, c, k, ch]) => {
        if (k === K_CHAR && words[w][c] !== ch) add += ms;
        return [t + add, w, c, k, ch];
      });
      return s;
    };
    expect(mistakePace(shifted(200))).toMatchObject({ total: 4, hesitant: 4, letters: [['o', 4]] });
    expect(coachTips(shifted(200), history)[0].kind).toBe('unsure');
    expect(coachTips(shifted(-50), history)[0].kind).toBe('slow-down');
  });

  it('says speed up after a run of very accurate tests', () => {
    const clean = history.map((s) => ({ ...s, acc: 99 }));
    expect(coachTips(sess(100, ['a'], {}, { acc: 99 }), clean)[0].kind).toBe('speed-up');
    expect(coachTips(sess(100, ['a'], {}, { acc: 99 }), history)).toEqual([]);
  });

  it('flags a fast but sloppy test', () => {
    expect(coachTips(sess(100, ['a'], {}, { acc: 96, wpm: 46 }), history)[0].kind).toBe('rushed');
  });

  it('points to the mix-up drill and to space errors', () => {
    const s = sess(100, ['hot', 'not', 'go'], { '0:1': 'a', '1:1': 'a' });
    expect(coachTips(s, history).map((t) => t.kind)).toEqual([]); // twice is not yet a pattern
    const before = sess(50, ['hot'], { '0:1': 'a' });
    expect(coachTips(s, [...history, before]).map((t) => t.kind)).toEqual(['mixup']);
    const sp = sess(100, ['a', 'b', 'c', 'd']);
    sp.ks.push([0, 0, 1, K_SKIPPED_SPACE, ''], [0, 1, 1, K_SKIPPED_SPACE, ''], [0, 2, 1, K_SKIPPED_SPACE, '']);
    expect(coachTips(sp, history).map((t) => t.kind)).toEqual(['space']);
  });

  it('stays quiet after drills', () => {
    expect(coachTips(sess(100, ['a'], {}, { acc: 80, mode: { kind: 'drill', label: 'x', targets: [] } }), history)).toEqual([]);
  });
});
