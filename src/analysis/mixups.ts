import { dictionary } from '../content/generator';
import { K_CHAR, type Lang, type SessionRecord } from '../types';

const LETTER = /^\p{L}$/u;

export interface Slips {
  /** First attempts at a letter that hit another letter: [expected, typed], lower case. */
  confusions: [string, string][];
  /** First attempts that typed the letter after the expected one (fingers out of order). */
  orderSlips: number;
  /** All first attempts at a letter position. */
  attempts: number;
}

/**
 * Wrong letters on the first attempt at each position of a session. Order
 * slips ("teh") and case slips are counted apart: they are not a mix-up of two
 * keys, but of timing.
 */
export function slips(s: SessionRecord): Slips {
  const seen = new Set<string>();
  const out: Slips = { confusions: [], orderSlips: 0, attempts: 0 };
  for (const [, w, c, kind, ch] of s.ks) {
    if (kind !== K_CHAR) continue;
    const target = s.words[w];
    if (target === undefined || c >= target.length) continue;
    const id = `${w}:${c}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.attempts++;
    const want = target[c];
    if (ch === want) continue;
    if (ch === target[c + 1]) out.orderSlips++;
    else {
      const [a, b] = [want.toLowerCase(), ch.toLowerCase()];
      if (a !== b && LETTER.test(a) && LETTER.test(b)) out.confusions.push([a, b]);
    }
  }
  return out;
}

export interface Mixup {
  /** The two letters, sorted: the drill target key. */
  key: string;
  /** Expected key[0], typed key[1]. */
  ab: number;
  /** Expected key[1], typed key[0]. */
  ba: number;
  total: number;
  /** Per 1000 first attempts. */
  rate: number;
}

const RECENT = 100;

/** Letter pairs you mix up, from your recent normal tests (both directions merged), most frequent first. */
export function mixups(sessions: SessionRecord[], lang: Lang): Mixup[] {
  const recent = sessions
    .filter((s) => s.lang === lang && s.mode.kind !== 'drill')
    .sort((a, b) => a.startedAt - b.startedAt)
    .slice(-RECENT);
  const counts = new Map<string, number>();
  let attempts = 0;
  for (const s of recent) {
    const r = slips(s);
    attempts += r.attempts;
    for (const [a, b] of r.confusions) counts.set(a + b, (counts.get(a + b) ?? 0) + 1);
  }
  const pairs = new Map<string, Mixup>();
  for (const [ab, n] of counts) {
    const key = [...ab].sort().join('');
    const m = pairs.get(key) ?? { key, ab: 0, ba: 0, total: 0, rate: 0 };
    if (ab === key) m.ab += n;
    else m.ba += n;
    m.total += n;
    pairs.set(key, m);
  }
  return [...pairs.values()]
    .filter((m) => m.total >= 3)
    .map((m) => ({ ...m, rate: attempts ? (m.total / attempts) * 1000 : 0 }))
    .sort((x, y) => y.total - x.total);
}

/**
 * Minimal pairs for letters a and b: words that turn into another real word
 * when one letter is swapped, as "hot hat". Frequent words first.
 */
export function contrastPairs(lang: Lang, key: string, max = 20): string[] {
  const [a, b] = [...key];
  const dict = dictionary(lang).slice(0, 5000);
  const known = new Set(dict);
  const out: string[] = [];
  const used = new Set<string>();
  for (const w of dict) {
    if (out.length >= max) break;
    if (w.length < 3 || used.has(w)) continue;
    for (let i = 0; i < w.length; i++) {
      const swap = w[i] === a ? b : w[i] === b ? a : null;
      if (!swap) continue;
      const other = w.slice(0, i) + swap + w.slice(i + 1);
      if (!known.has(other) || used.has(other)) continue;
      used.add(w).add(other);
      out.push(`${w} ${other}`);
      break;
    }
  }
  return out;
}

/**
 * For a mix-up drill of letters a and b: contrast pairs (typed one right after
 * the other), then frequent words that contain both letters.
 */
export function mixupCandidates(lang: Lang, key: string, max = 40): string[] {
  const [a, b] = [...key];
  const out = contrastPairs(lang, key, max / 2);
  for (const w of dictionary(lang).slice(0, 5000)) {
    if (out.length >= max) break;
    if (w.includes(a) && w.includes(b)) out.push(w);
  }
  return out;
}
