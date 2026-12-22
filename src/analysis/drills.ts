import { capitalise, dictionary, pick, type Rng } from '../content/generator';
import { K_CHAR, K_MISSED_SPACE, K_SKIPPED_SPACE, type DrillTarget, type Keystroke, type Lang } from '../types';
import { mixupCandidates, type Mixup } from './mixups';
import type { Weakness, WeaknessReport } from './weakness';

const LETTER = /\p{L}/u;
const MAX_CANDIDATES = 40;

/** Real words that exercise a target (frequent words first). */
export function candidatesFor(lang: Lang, target: DrillTarget): string[] {
  const dict = dictionary(lang);
  const key = target.key;
  switch (target.kind) {
    case 'word':
      return [key];
    case 'bigram':
    case 'trigram': {
      const k = key.toLowerCase();
      return firstN(dict.filter((w) => w.toLowerCase().includes(k) && w.length > k.length), MAX_CANDIDATES);
    }
    case 'char':
      return charCandidates(dict, key);
    case 'transition':
      return transitionCandidates(dict, key);
    case 'mixup':
      return mixupCandidates(lang, key, MAX_CANDIDATES);
  }
}

/** Word pairs "x y" where x ends with the first char of the key and y starts with the second. */
function transitionCandidates(dict: string[], key: string): string[] {
  const [a, b] = [key[0], key[key.length - 1]];
  const base = dict.slice(0, 3000);
  const ends = LETTER.test(a) ? base.filter((w) => w.endsWith(a) && w.length > 1) : base.slice(0, 200).map((w) => w + a);
  let starts: string[];
  if (!LETTER.test(b)) starts = base.slice(0, 200).map((w) => b + w);
  else if (b !== b.toLowerCase()) {
    const caps = base.filter((w) => w.startsWith(b));
    starts = caps.length >= 5 ? caps : base.filter((w) => w.startsWith(b.toLowerCase())).map(capitalise);
  } else starts = base.filter((w) => w.startsWith(b) && w.length > 1);
  if (!ends.length || !starts.length) return [];
  return Array.from({ length: MAX_CANDIDATES }, (_, i) => `${ends[i % Math.min(ends.length, 25)]} ${starts[(i * 7) % Math.min(starts.length, 25)]}`);
}

function firstN<T>(arr: T[], n: number): T[] {
  return arr.slice(0, n);
}

function charCandidates(dict: string[], ch: string): string[] {
  if (/\d/.test(ch)) {
    return Array.from({ length: 20 }, (_, i) => String(i * 7 + Number(ch) * 11).replace(/^/, ch));
  }
  if (!LETTER.test(ch)) {
    const base = dict.slice(0, 300);
    const wrap = (w: string) => {
      switch (ch) {
        case '"':
          return `"${w}"`;
        case '(':
        case ')':
          return `(${w})`;
        case "'":
          return `${w}'s`;
        case '-':
          return `${w}-${base[(w.length * 31) % base.length]}`;
        default:
          return w + ch;
      }
    };
    return firstN(base, MAX_CANDIDATES).map(wrap);
  }
  const lower = ch.toLowerCase();
  if (ch !== lower) {
    // Capital letter: words starting with it.
    const caps = dict.filter((w) => w.startsWith(ch));
    if (caps.length >= 5) return firstN(caps, MAX_CANDIDATES);
    return firstN(dict.filter((w) => w.toLowerCase().startsWith(lower)), MAX_CANDIDATES).map(capitalise);
  }
  // Prefer words where the letter occurs more than once, then any.
  const hits = dict.filter((w) => w.includes(ch));
  const multi = hits.filter((w) => w.split(ch).length > 2);
  return firstN([...multi.slice(0, 15), ...hits.filter((w) => !multi.slice(0, 15).includes(w))], MAX_CANDIDATES);
}

/** Generate drill text that cycles through the targets. */
export function drillWords(lang: Lang, targets: DrillTarget[], length = 50, rnd: Rng = Math.random): string[] {
  const groups = targets.map((t) => candidatesFor(lang, t)).filter((g) => g.length > 0);
  if (groups.length === 0) return [];
  const out: string[] = [];
  let prev = '';
  for (let i = 0; i < length; i++) {
    const g = groups[i % groups.length];
    let w = pick(g, rnd);
    for (let tries = 0; w === prev && g.length > 1 && tries < 5; tries++) w = pick(g, rnd);
    out.push(w);
    prev = w;
  }
  // Shuffle in blocks so the same target does not appear in a rigid rhythm.
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  // Transition candidates are word pairs.
  return out.flatMap((w) => w.split(' '));
}

const TARGET_KIND = { chars: 'char', bigrams: 'bigram', trigrams: 'trigram', words: 'word', transitions: 'transition' } as const;

export function toTarget(w: Weakness): DrillTarget {
  return { kind: TARGET_KIND[w.kind], key: w.key };
}

export const mixupTarget = (m: Mixup): DrillTarget => ({ kind: 'mixup', key: m.key });

/** A mixed drill from the strongest signals in the report (and your most frequent letter mix-up). */
export function smartTargets(r: WeaknessReport, mix: Mixup[] = []): DrillTarget[] {
  return [
    ...mix.slice(0, 1).map(mixupTarget),
    ...r.bigrams.slice(0, 3).map(toTarget),
    ...r.trigrams.slice(0, 2).map(toTarget),
    ...r.words.slice(0, 3).map(toTarget),
    ...r.chars.slice(0, 2).map(toTarget),
    ...r.transitions.slice(0, 2).map(toTarget),
  ];
}

export function targetLabel(t: DrillTarget): string {
  if (t.kind === 'transition') return t.key.replace(' ', '␣');
  if (t.kind === 'mixup') return `${t.key[0]}/${t.key[1]}`;
  return t.kind === 'word' ? t.key : t.kind === 'char' ? `“${t.key}”` : `-${t.key}-`;
}

/** How often each mistake comes back in a repeat round. */
export const REPEATS = 2;

/** Indices of words with a wrong letter, and of words whose following space went wrong. */
function wrongIndices(words: string[], typed: string[], ks: Keystroke[]): { single: Set<number>; pair: Set<number> } {
  const single = new Set<number>();
  const pair = new Set<number>();
  typed.forEach((t, i) => {
    if (words[i] !== undefined && t !== words[i] && i < typed.length - 1) single.add(i);
  });
  for (const [, w, c, kind, ch] of ks) {
    const target = words[w];
    if (target === undefined) continue;
    if (kind === K_MISSED_SPACE || kind === K_SKIPPED_SPACE) pair.add(w);
    else if (kind === K_CHAR && (c >= target.length || target[c] !== ch)) single.add(w);
  }
  return { single, pair };
}

/** Words with a wrong letter anywhere in the session. */
export function wrongWords(words: string[], typed: string[], ks: Keystroke[]): Set<string> {
  return new Set([...wrongIndices(words, typed, ks).single].map((i) => words[i]));
}

/** Words that had a wrong letter the last time they came up: a repeat round didn't fix them. */
export function stillWrong(words: string[], typed: string[], ks: Keystroke[]): string[] {
  const { single } = wrongIndices(words, typed, ks);
  const last = new Map<string, number>();
  typed.forEach((_, i) => words[i] !== undefined && last.set(words[i], i));
  return [...last].filter(([, i]) => single.has(i)).map(([w]) => w);
}

/**
 * What to repeat after a test, in the exact form from the text (case and
 * punctuation included). A word with a wrong letter comes back alone; a letter
 * typed where the space belongs comes back with the next word, so the
 * transition gets trained too.
 */
export function mistakeItems(words: string[], typed: string[], ks: Keystroke[]): string[] {
  const { single, pair } = wrongIndices(words, typed, ks);
  const out = new Set<string>();
  const idx = [...new Set([...single, ...pair])].sort((a, b) => a - b);
  for (const i of idx) {
    out.add(pair.has(i) && words[i + 1] !== undefined ? `${words[i]} ${words[i + 1]}` : words[i]);
  }
  return [...out];
}

/**
 * Each item `reps` times and each of `extras` once, shuffled so that no item
 * (and, where possible, no word) follows itself. Returns the words to type.
 */
export function repeatWords(items: string[], reps = REPEATS, rnd: Rng = Math.random, extras: string[] = []): string[] {
  const rem = new Map([...extras.map((i) => [i, 1] as const), ...items.map((i) => [i, reps] as const)]);
  let total = [...rem.values()].reduce((a, n) => a + n, 0);
  const first = (i: string) => i.split(' ')[0];
  const last = (i: string) => i.split(' ').at(-1);
  const out: string[] = [];
  let prev: string | null = null;
  while (total > 0) {
    const left = [...rem.keys()].filter((k) => rem.get(k)! > 0);
    const notPrev = left.filter((k) => k !== prev);
    const noRepeat = notPrev.filter((k) => prev === null || first(k) !== last(prev));
    const pool = noRepeat.length ? noRepeat : notPrev.length ? notPrev : left;
    // An item that needs more than half of the remaining slots has to go now,
    // or it would end up next to itself.
    const forced = pool.find((k) => rem.get(k)! * 2 > total);
    const k = forced ?? pool[Math.floor(rnd() * pool.length)];
    out.push(k);
    rem.set(k, rem.get(k)! - 1);
    total--;
    prev = k;
  }
  return out.flatMap((i) => i.split(' '));
}
