import type { Rng } from '../content/generator';
import type { Lang, SessionRecord } from '../types';
import { mistakeItems } from './drills';

/** Label of the repeat-mistakes round (also how its sessions are recognised). */
export const REPEAT_LABEL = 'your mistakes';
/** A stubborn item is resolved after this many later sessions in which it was typed without a mistake. */
export const CLEAN_TO_RESOLVE = 2;
const MAX_AGE_MS = 30 * 86_400_000;
const MAX_ITEMS = 15;

const isRepeatRound = (s: SessionRecord) => s.mode.kind === 'drill' && s.mode.label === REPEAT_LABEL;

/** Was the item (a word, or a word pair "a b") typed to the end in this session? */
function occurs(s: SessionRecord, item: string): boolean {
  const parts = item.split(' ');
  for (let i = 0; i + parts.length <= s.typed.length; i++) {
    if (parts.every((p, j) => s.words[i + j] === p && s.typed[i + j] === p)) return true;
  }
  return false;
}

/**
 * Words (or word pairs) still wrong at the end of a repeat round. Instead of
 * repeating them again right away, they come back in later tests (spaced
 * repetition) until they have been typed cleanly in CLEAN_TO_RESOLVE later
 * sessions. A clean repeat round doesn't count towards that: it is typed right
 * after the mistake, which is what spaced repetition is meant to avoid. A
 * mistake in one still counts. Newest first.
 */
export function stubbornItems(sessions: SessionRecord[], lang: Lang, now = Date.now()): string[] {
  const sorted = sessions.filter((s) => s.lang === lang && now - s.startedAt < MAX_AGE_MS).sort((a, b) => a.startedAt - b.startedAt);
  /** item → clean sessions since its last mistake */
  const open = new Map<string, number>();
  for (const s of sorted) {
    const errs = new Set(mistakeItems(s.words, s.typed, s.ks));
    for (const [item, clean] of [...open]) {
      if (errs.has(item)) open.set(item, 0);
      else if (!isRepeatRound(s) && occurs(s, item)) {
        if (clean + 1 >= CLEAN_TO_RESOLVE) open.delete(item);
        else open.set(item, clean + 1);
      }
    }
    if (isRepeatRound(s)) {
      for (const item of errs) {
        open.delete(item); // re-insert, so the newest come first
        open.set(item, 0);
      }
    }
  }
  return [...open.keys()].reverse().slice(0, MAX_ITEMS);
}

/**
 * Mix items into generated words: about one in `every` words is replaced by
 * the next item (a pair takes two words), cycling through the items.
 */
export function mixIn(words: string[], items: string[], rnd: Rng = Math.random, every = 8): string[] {
  if (!items.length) return words;
  const out: string[] = [];
  let next = 1 + Math.floor(rnd() * every);
  let k = Math.floor(rnd() * items.length);
  words.forEach((w, i) => {
    if (i === next) {
      out.push(...items[k % items.length].split(' '));
      k++;
      next += every - 1 + Math.floor(rnd() * 3);
    } else out.push(w);
  });
  return out;
}
