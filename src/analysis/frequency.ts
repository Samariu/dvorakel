import { quotes } from '../content/generator';
import type { Lang } from '../types';
import { wordCore, type Extracted } from './extract';

export type FreqKind = keyof Extracted;

/** How often each item occurs per 1000 characters of everyday text. */
export type FreqTable = Record<FreqKind, Map<string, number>>;

const LETTER = /\p{L}/u;
const cache = new Map<Lang, FreqTable>();

/**
 * Item frequencies in everyday text. The reference corpus is the modern quotes
 * (everyday sentences with capitals and punctuation), counted with the same
 * keys as the analysis: chars as typed, letter pairs/triples within words in
 * lower case, words without surrounding punctuation, transitions as `e t`.
 */
export function frequencies(lang: Lang): FreqTable {
  let t = cache.get(lang);
  if (!t) {
    t = countFrequencies(quotes(lang).filter((q) => q.kind === 'modern').map((q) => q.text));
    cache.set(lang, t);
  }
  return t;
}

export function countFrequencies(texts: string[]): FreqTable {
  const counts: FreqTable = { chars: new Map(), bigrams: new Map(), trigrams: new Map(), words: new Map(), transitions: new Map() };
  const inc = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  let total = 0;
  for (const text of texts) {
    const words = text.split(/\s+/).filter(Boolean);
    total += words.join(' ').length;
    words.forEach((w, i) => {
      for (const ch of w) inc(counts.chars, ch);
      const lw = w.toLowerCase();
      for (let j = 1; j < lw.length; j++) {
        if (LETTER.test(lw[j - 1]) && LETTER.test(lw[j])) inc(counts.bigrams, lw.slice(j - 1, j + 1));
        if (j >= 2 && LETTER.test(lw[j - 2]) && LETTER.test(lw[j - 1]) && LETTER.test(lw[j])) inc(counts.trigrams, lw.slice(j - 2, j + 1));
      }
      const core = wordCore(w);
      if (core) inc(counts.words, core);
      const next = words[i + 1];
      if (next) inc(counts.transitions, `${w[w.length - 1]} ${next[0]}`);
    });
  }
  const per1000 = 1000 / Math.max(1, total);
  for (const m of Object.values(counts)) for (const [k, v] of m) m.set(k, v * per1000);
  return counts;
}

/**
 * Occurrences per 1000 characters. Items the corpus doesn't contain get a small
 * floor, so they can still show up, but behind frequent ones.
 */
export function perThousand(t: FreqTable, kind: FreqKind, key: string): number {
  const v = t[kind].get(key);
  if (v !== undefined) return v;
  // Words are often capitalised at the start of a sentence.
  if (kind === 'words') {
    const alt = t.words.get(key.toLowerCase()) ?? t.words.get(key[0]?.toUpperCase() + key.slice(1));
    if (alt !== undefined) return alt;
  }
  return 0.005;
}
