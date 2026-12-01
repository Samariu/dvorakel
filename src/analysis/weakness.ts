import type { Lang, SessionRecord } from '../types';
import { extract, type Extracted, type Sample } from './extract';
import { frequencies, perThousand } from './frequency';

export type StatKind = keyof Extracted; // 'chars' | 'bigrams' | 'trigrams' | 'words' | 'transitions'

export interface KeyStat {
  key: string;
  /** Weighted number of observations. */
  n: number;
  /** Weighted number of errors. */
  err: number;
  msSum: number;
  /** Weighted number of timed observations. */
  msN: number;
}

export type Aggregate = Record<StatKind, Map<string, KeyStat>>;

export interface AggregateInfo {
  agg: Aggregate;
  sessions: number;
  /** How many of `sessions` were abandoned before the end. */
  abandoned: number;
  keystrokes: number;
}

/** Sessions this many sessions ago count half as much as the newest one. */
export const HALF_LIFE_SESSIONS = 25;
export const MAX_SESSIONS = 150;

function add(map: Map<string, KeyStat>, s: Sample, weight: number) {
  let st = map.get(s.key);
  if (!st) {
    st = { key: s.key, n: 0, err: 0, msSum: 0, msN: 0 };
    map.set(s.key, st);
  }
  st.n += weight;
  if (s.err) st.err += weight;
  if (s.ms !== undefined) {
    st.msSum += s.ms * weight;
    st.msN += weight;
  }
}

export const emptyAggregate = (): Aggregate => ({ chars: new Map(), bigrams: new Map(), trigrams: new Map(), words: new Map(), transitions: new Map() });

/**
 * Aggregate samples over sessions, newest weighted most. `sessions` in any order.
 * Age and the session limit count completed sessions only, so restarting a lot
 * doesn't push older data out faster; an abandoned session gets the weight of
 * the next completed one after it.
 *
 * Drills (incl. repeat-mistakes rounds) are left out: there the same items come
 * again and again, warmed up, so they look faster than in normal text and would
 * drop off the list before they are fixed in real typing.
 */
export function aggregate(sessions: SessionRecord[]): AggregateInfo {
  const sorted = sessions.filter((s) => s.mode.kind !== 'drill').sort((a, b) => b.startedAt - a.startedAt);
  const agg = emptyAggregate();
  let keystrokes = 0;
  let age = 0;
  let used = 0;
  let abandoned = 0;
  for (const s of sorted) {
    if (age >= MAX_SESSIONS) break;
    const weight = Math.pow(0.5, age / HALF_LIFE_SESSIONS);
    const ex = extract(s.words, s.typed, s.ks);
    keystrokes += s.ks.length;
    for (const kind of Object.keys(agg) as StatKind[]) {
      for (const sample of ex[kind]) add(agg[kind], sample, weight);
    }
    used++;
    if (s.abandoned) abandoned++;
    else age++;
  }
  return { agg, sessions: used, abandoned, keystrokes };
}

export interface Weakness {
  key: string;
  kind: StatKind;
  samples: number;
  /** Shrunk average latency (ms; per char for words). */
  ms: number;
  /** Relative to the typical item of this kind: 1.3 = 30 % slower. */
  slowness: number;
  errRate: number;
  /** Occurrences per 1000 characters of everyday text. */
  perK: number;
  /** Time lost to this item per 1000 characters of everyday text (ms): frequency × extra time, errors included. */
  cost: number;
  /** Ranking score (= cost). */
  score: number;
}

export const MIN_SAMPLES: Record<StatKind, number> = { chars: 8, bigrams: 5, trigrams: 4, words: 2, transitions: 4 };

/** Pseudo-observations pulling small samples towards the typical value. */
const PRIOR = 3;
/** One error costs about this many typical keystrokes (backspace, retype, hesitation). */
const ERROR_COST = 4;
/** Keystroke intervals one timed sample spans (words are timed per char). */
const INTERVALS: Record<StatKind, number> = { chars: 1, bigrams: 1, trigrams: 2, words: 1, transitions: 2 };

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function weightedMedian(pairs: [value: number, weight: number][]): number {
  const total = pairs.reduce((a, p) => a + p[1], 0);
  if (total <= 0) return 0;
  const sorted = [...pairs].sort((a, b) => a[0] - b[0]);
  let acc = 0;
  for (const [v, w] of sorted) {
    acc += w;
    if (acc >= total / 2) return v;
  }
  return sorted[sorted.length - 1][0];
}

/**
 * Rank the weakest items of one kind (weakest first) by the time they cost in
 * everyday text: how often they occur × how much slower (and more error-prone)
 * they are than your typical item. `freq` gives occurrences per 1000 chars.
 */
export function rankWeaknesses(
  map: Map<string, KeyStat>,
  kind: StatKind,
  freq: (key: string) => number = () => 1,
  minSamples = MIN_SAMPLES[kind],
): Weakness[] {
  // Typical latency: median over all timed samples (each key weighted by its sample count).
  const timed = [...map.values()].filter((s) => s.msN > 0);
  const baseline = weightedMedian(timed.map((s) => [s.msSum / s.msN, s.msN]));
  if (!baseline) return [];
  let errSum = 0;
  let nSum = 0;
  for (const s of map.values()) {
    errSum += s.err;
    nSum += s.n;
  }
  const typicalErr = nSum ? errSum / nSum : 0;
  const keystroke = baseline / INTERVALS[kind];
  const res: Weakness[] = [];
  for (const s of map.values()) {
    if (s.n < minSamples) continue;
    const ms = (s.msSum + PRIOR * baseline) / (s.msN + PRIOR);
    const errRate = (s.err + typicalErr * PRIOR) / (s.n + PRIOR);
    const slowness = ms / baseline;
    const slowPart = Math.max(0, ms - baseline) * (kind === 'words' ? s.key.length : 1);
    const errPart = Math.max(0, errRate - typicalErr) * ERROR_COST * keystroke;
    const perK = freq(s.key);
    const cost = perK * (slowPart + errPart);
    res.push({ key: s.key, kind, samples: s.n, ms, slowness, errRate, perK, cost, score: cost });
  }
  // Only items that are actually worse than typical are weaknesses.
  return res.filter((w) => w.cost > 0 && (w.slowness > 1.02 || w.errRate > typicalErr * 1.2)).sort((a, b) => b.score - a.score);
}

export interface WeaknessReport {
  sessions: number;
  abandoned: number;
  keystrokes: number;
  chars: Weakness[];
  bigrams: Weakness[];
  trigrams: Weakness[];
  words: Weakness[];
  transitions: Weakness[];
}

/** `sessions` should be of one language (`lang`); drills are ignored. */
export function weaknessReport(sessions: SessionRecord[], lang: Lang = 'en'): WeaknessReport {
  const { agg, sessions: n, abandoned, keystrokes } = aggregate(sessions);
  const f = frequencies(lang);
  const rank = (kind: StatKind) => rankWeaknesses(agg[kind], kind, (k) => perThousand(f, kind, k));
  return {
    sessions: n,
    abandoned,
    keystrokes,
    chars: rank('chars').filter((w) => w.key !== ' '),
    bigrams: rank('bigrams'),
    trigrams: rank('trigrams'),
    words: rank('words'),
    transitions: rank('transitions'),
  };
}
