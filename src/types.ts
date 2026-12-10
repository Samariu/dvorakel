export type Lang = 'en' | 'de';

/** `transition`: last char of a word → space → first char of the next, keyed like `e t`. */
/** `mixup`: two letters you confuse, key = both letters sorted (e.g. "ao"). */
export type DrillTarget = { kind: 'char' | 'bigram' | 'trigram' | 'word' | 'transition' | 'mixup'; key: string };

export type ModeSpec =
  | { kind: 'time'; seconds: number }
  | { kind: 'words'; count: number }
  | { kind: 'quote'; length: QuoteLength }
  | { kind: 'custom' }
  | { kind: 'drill'; label: string; targets: DrillTarget[] };

export type QuoteLength = 'short' | 'medium' | 'long' | 'any';

/** Which quotes to draw from: everyday sentences, old literature, or both. */
export type QuoteSource = 'modern' | 'classic' | 'any';

/** Keystroke kinds stored compactly in session records. */
export const K_CHAR = 0;
export const K_SPACE = 1;
export const K_BACK = 2;
export const K_WORD_BACK = 3;
/**
 * A letter typed where the space belonged. It takes the
 * space's slot (one wrong keystroke at the end of word `w`) and word `w + 1`
 * starts empty. Sessions recorded before this rule used the letter as the
 * first character of word `w + 1` instead.
 */
export const K_MISSED_SPACE = 4;
/**
 * A forgotten space: the letter typed after a complete word was the first
 * letter of the next word. Recorded as this marker (one error on the space of
 * word `w`, no character) followed by a K_CHAR at char 0 of word `w + 1`.
 */
export const K_SKIPPED_SPACE = 5;

/**
 * One keystroke: [ms since test start, word index, char index (position in the
 * typed word *before* the key), kind, typed character ('' for deletions)].
 */
export type Keystroke = [number, number, number, number, string];

export interface CharCounts {
  correct: number;
  incorrect: number;
  extra: number;
  missed: number;
}

export interface SessionResult {
  wpm: number;
  raw: number;
  acc: number;
  consistency: number;
  durationMs: number;
  chars: CharCounts;
  /** Cumulative WPM per elapsed second. */
  wpmSeries: number[];
  /** Raw WPM within each second. */
  rawSeries: number[];
  /** Errors within each second. */
  errSeries: number[];
}

export interface SessionRecord extends SessionResult {
  /** Local IndexedDB key; differs between browsers. */
  id?: number;
  /** Stable id across browsers (set when stored). */
  uid?: string;
  startedAt: number;
  dateKey: string;
  lang: Lang;
  mode: ModeSpec;
  punctuation: boolean;
  numbers: boolean;
  noBackspace: boolean;
  /** Target words of the test (only those reached are stored for time tests). */
  words: string[];
  /** What was typed for each word. */
  typed: string[];
  ks: Keystroke[];
  /** Time/word tests: size of the word pool (200, 1000, 5000). Missing on tests before it was stored. */
  poolSize?: number;
  /** Quote tests: which quotes were drawn from. Missing on tests before it was stored. */
  quoteSource?: QuoteSource;
  source?: string;
  /** Quote mode: identifies the quote, so it isn't served again soon. */
  quoteKey?: string;
  /**
   * The test was started (at least one key typed) but restarted or left before
   * it finished. Its keystrokes feed the weak-spot analysis, but it is kept out
   * of speed/accuracy stats, personal bests and the streak.
   */
  abandoned?: boolean;
}
