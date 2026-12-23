import type { Lang, SessionRecord } from '../types';
import { stillWrong, wrongWords } from './drills';

/** Label of the repeat-mistakes round (also how its sessions are recognised). */
export const REPEAT_LABEL = 'your mistakes';
/** A stubborn item is resolved once it was typed without a mistake on this many later days. */
export const CLEAN_DAYS_TO_RESOLVE = 2;
const MAX_AGE_MS = 30 * 86_400_000;

const isRepeatRound = (s: SessionRecord) => s.mode.kind === 'drill' && s.mode.label === REPEAT_LABEL;

/** Was the word typed to the end in this session? */
const occurs = (s: SessionRecord, word: string) => s.typed.some((t, i) => t === word && s.words[i] === word);

interface Open {
  /** Days it was typed cleanly since its last mistake. */
  cleanDays: number;
  /** The last day that counted: of its last mistake, or of its last clean day. */
  lastDay: string;
}

/**
 * Words that were wrong the last time they came up in a repeat round (one slip
 * in a round is often chance) and haven't been typed cleanly on
 * CLEAN_DAYS_TO_RESOLVE later days yet. Several clean
 * tries on one day count once, and the day of the mistake doesn't count:
 * getting it right a minute later shows short-term memory, not learning.
 */
export function stubbornItems(sessions: SessionRecord[], lang: Lang, now = Date.now()): Map<string, Open> {
  const sorted = sessions.filter((s) => s.lang === lang && now - s.startedAt < MAX_AGE_MS).sort((a, b) => a.startedAt - b.startedAt);
  const open = new Map<string, Open>();
  for (const s of sorted) {
    const errs = wrongWords(s.words, s.typed, s.ks);
    for (const [item, o] of [...open]) {
      if (errs.has(item)) open.set(item, { cleanDays: 0, lastDay: s.dateKey });
      else if (o.lastDay < s.dateKey && occurs(s, item)) {
        if (o.cleanDays + 1 >= CLEAN_DAYS_TO_RESOLVE) open.delete(item);
        else open.set(item, { cleanDays: o.cleanDays + 1, lastDay: s.dateKey });
      }
    }
    if (isRepeatRound(s)) for (const item of stillWrong(s.words, s.typed, s.ks)) open.set(item, { cleanDays: 0, lastDay: s.dateKey });
  }
  return open;
}

/** Stubborn items to review today (not settled today yet), the longest-waiting first. */
export function dueItems(sessions: SessionRecord[], lang: Lang, today: string, now = Date.now()): string[] {
  return [...stubbornItems(sessions, lang, now)]
    .filter(([, o]) => o.lastDay < today)
    .sort(([, a], [, b]) => (a.lastDay < b.lastDay ? -1 : a.lastDay > b.lastDay ? 1 : 0))
    .map(([item]) => item);
}
