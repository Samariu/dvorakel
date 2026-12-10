import type { DrillTarget, SessionRecord } from '../types';
import { extract, wordCore, type Extracted } from './extract';
import { median, MIN_SAMPLES, type StatKind } from './weakness';

const STAT_KIND: Record<Exclude<DrillTarget['kind'], 'mixup'>, StatKind> = {
  char: 'chars',
  bigram: 'bigrams',
  trigram: 'trigrams',
  word: 'words',
  transition: 'transitions',
};

/** The analysis key a drill target is measured under (null: not measurable, e.g. word pairs). */
export function statKey(t: DrillTarget): { kind: StatKind; key: string } | null {
  if (t.kind === 'mixup') return null;
  const kind = STAT_KIND[t.kind];
  if (t.kind === 'bigram' || t.kind === 'trigram') return { kind, key: t.key.toLowerCase() };
  if (t.kind === 'word') {
    if (t.key.includes(' ')) return null;
    const core = wordCore(t.key);
    return core ? { kind, key: core } : null;
  }
  return { kind, key: t.key };
}

export interface PeriodStat {
  /** Item latency relative to your average for this kind in the same period (1.3 = 30 % slower). */
  rel: number | null;
  errRate: number;
  samples: number;
}

export interface DrillEffect {
  target: DrillTarget;
  kind: StatKind;
  key: string;
  drills: number;
  firstDrill: number;
  lastDrill: number;
  before: PeriodStat;
  after: PeriodStat;
  /** Both periods have enough samples to compare. */
  ready: boolean;
}

/** Normal tests before the first drill that count as "before". */
const BEFORE_SESSIONS = 40;

function periodStat(exs: Extracted[], kind: StatKind, key: string): PeriodStat {
  let allMs = 0;
  let allN = 0;
  let ms = 0;
  let msN = 0;
  let n = 0;
  let err = 0;
  for (const ex of exs) {
    for (const s of ex[kind]) {
      if (s.ms !== undefined) {
        allMs += s.ms;
        allN++;
      }
      if (s.key !== key) continue;
      n++;
      if (s.err) err++;
      if (s.ms !== undefined) {
        ms += s.ms;
        msN++;
      }
    }
  }
  return { rel: msN && allN ? ms / msN / (allMs / allN) : null, errRate: n ? err / n : 0, samples: n };
}

/**
 * For each drilled item: how it did in normal tests before its first drill
 * versus after. Speed is relative to your average in the same period, so
 * general progress doesn't count as a drill effect.
 */
export function drillEffects(sessions: SessionRecord[]): DrillEffect[] {
  const sorted = [...sessions].sort((a, b) => a.startedAt - b.startedAt);
  const normal = sorted.filter((s) => s.mode.kind !== 'drill');
  const exCache = new Map<SessionRecord, Extracted>();
  const ex = (s: SessionRecord) => {
    let e = exCache.get(s);
    if (!e) exCache.set(s, (e = extract(s.words, s.typed, s.ks)));
    return e;
  };
  const byItem = new Map<string, { target: DrillTarget; kind: StatKind; key: string; times: number[] }>();
  for (const s of sorted) {
    if (s.mode.kind !== 'drill') continue;
    for (const t of s.mode.targets) {
      const sk = statKey(t);
      if (!sk) continue;
      const id = `${sk.kind}:${sk.key}`;
      const item = byItem.get(id) ?? { target: t, ...sk, times: [] };
      item.times.push(s.startedAt);
      byItem.set(id, item);
    }
  }
  const out: DrillEffect[] = [];
  for (const item of byItem.values()) {
    const first = item.times[0];
    const before = normal.filter((s) => s.startedAt < first).slice(-BEFORE_SESSIONS).map(ex);
    const after = normal.filter((s) => s.startedAt > first).map(ex);
    const b = periodStat(before, item.kind, item.key);
    const a = periodStat(after, item.kind, item.key);
    const min = MIN_SAMPLES[item.kind];
    out.push({
      target: item.target,
      kind: item.kind,
      key: item.key,
      drills: item.times.length,
      firstDrill: first,
      lastDrill: item.times[item.times.length - 1],
      before: b,
      after: a,
      ready: b.samples >= min && a.samples >= min,
    });
  }
  return out.sort((x, y) => y.lastDrill - x.lastDrill);
}

/** A new sitting starts after this long without a test. */
const SITTING_GAP_MS = 20 * 60_000;

export interface Fatigue {
  /** What dropped: accuracy (points below usual) or speed (share below usual in the same kind of test). */
  kind: 'accuracy' | 'speed';
  drop: number;
}

const sameKind = (s: SessionRecord) => `${s.lang}|${JSON.stringify(s.mode)}|${s.poolSize ?? ''}|${s.punctuation ? 'p' : ''}`;

/**
 * Signs of fatigue in the current sitting: its last 3 normal tests are clearly
 * worse than usual, after some practice time in that sitting (so a cold start
 * isn't mistaken for fatigue). Worse means accuracy on average 1.5 points below
 * your usual (with at least 2 of the 3 a point below, so one bad test doesn't
 * count), or speed 8 % below your usual in the same kind of test. All typing
 * counts as practice time, repeat rounds and drills included.
 * `sessions`: stored sessions in any order, including the one just finished.
 */
export function fatigue(sessions: SessionRecord[]): Fatigue | null {
  const all = [...sessions].sort((a, b) => a.startedAt - b.startedAt);
  if (!all.length) return null;
  let start = all.length - 1;
  while (start > 0 && all[start].startedAt - (all[start - 1].startedAt + all[start - 1].durationMs) < SITTING_GAP_MS) start--;
  const sitting = all.slice(start);
  const isTest = (s: SessionRecord) => s.mode.kind !== 'drill' && !s.abandoned;
  const last3 = sitting.filter(isTest).slice(-3);
  if (last3.length < 3) return null;
  const warmMs = sitting.filter((s) => s.startedAt < last3[0].startedAt).reduce((a, s) => a + s.durationMs, 0);
  if (warmMs < 6 * 60_000) return null;
  const earlier = all.slice(0, start).filter(isTest).slice(-50);
  if (earlier.length < 10) return null;

  const usualAcc = median(earlier.map((s) => s.acc));
  const accDrop = usualAcc - last3.reduce((a, s) => a + s.acc, 0) / 3;
  if (accDrop >= 1.5 && last3.filter((s) => s.acc < usualAcc - 1).length >= 2) return { kind: 'accuracy', drop: accDrop };

  const ratios = last3.map((s) => {
    const same = earlier.filter((e) => sameKind(e) === sameKind(s));
    return same.length >= 5 ? s.wpm / median(same.slice(-20).map((e) => e.wpm)) : NaN;
  });
  if (ratios.every((x) => !Number.isNaN(x))) {
    const speedDrop = 1 - ratios.reduce((a, x) => a + x, 0) / 3;
    if (speedDrop >= 0.08 && ratios.filter((x) => x < 0.95).length >= 2) return { kind: 'speed', drop: speedDrop };
  }
  return null;
}

export interface PracticeBucket {
  /** Practice time at the end of the bucket, in minutes. */
  untilMin: number;
  wpm: number | null;
  acc: number | null;
  tests: number;
}

/**
 * Speed and accuracy of normal tests per block of practice time (all typing
 * counts as practice: tests, drills, abandoned tests). The block size grows
 * with the total so the chart keeps a sensible number of points.
 */
export function practiceBuckets(sessions: SessionRecord[]): { sizeMin: number; buckets: PracticeBucket[] } {
  const sorted = [...sessions].sort((a, b) => a.startedAt - b.startedAt);
  const totalMin = sorted.reduce((a, s) => a + s.durationMs, 0) / 60_000;
  const sizeMin = totalMin <= 300 ? 15 : totalMin <= 1200 ? 30 : totalMin <= 3600 ? 60 : 120;
  const buckets: { wpm: number; acc: number; tests: number }[] = [];
  let cum = 0;
  for (const s of sorted) {
    cum += s.durationMs / 60_000;
    const i = Math.max(0, Math.ceil(cum / sizeMin) - 1);
    while (buckets.length <= i) buckets.push({ wpm: 0, acc: 0, tests: 0 });
    if (s.mode.kind === 'drill' || s.abandoned) continue;
    buckets[i].wpm += s.wpm;
    buckets[i].acc += s.acc;
    buckets[i].tests++;
  }
  return {
    sizeMin,
    buckets: buckets.map((b, i) => ({
      untilMin: (i + 1) * sizeMin,
      wpm: b.tests ? b.wpm / b.tests : null,
      acc: b.tests ? b.acc / b.tests : null,
      tests: b.tests,
    })),
  };
}
