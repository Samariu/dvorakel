import type { ModeSpec, SessionRecord } from '../types';

/** Mode plus the word pool or quote source, where stored: "60 s · 200", "quote (medium) · modern". */
export function sessionLabel(s: Pick<SessionRecord, 'mode' | 'poolSize' | 'quoteSource'>): string {
  const extra = s.poolSize ? ` · ${s.poolSize >= 1000 ? `${s.poolSize / 1000}k` : s.poolSize}` : s.quoteSource ? ` · ${s.quoteSource === 'any' ? 'both' : s.quoteSource}` : '';
  return modeLabel(s.mode) + extra;
}

/**
 * Kind of test, for comparing like with like: mode, word pool or quote source,
 * punctuation and numbers. Tests from before the pool was stored get "?".
 */
export function testType(s: Pick<SessionRecord, 'mode' | 'poolSize' | 'quoteSource' | 'punctuation' | 'numbers'>): string {
  const words = s.mode.kind === 'time' || s.mode.kind === 'words';
  const unknown = (words && !s.poolSize) || (s.mode.kind === 'quote' && !s.quoteSource);
  const extras = words ? `${s.punctuation ? ' · punct.' : ''}${s.numbers ? ' · numbers' : ''}` : '';
  return sessionLabel(s) + (unknown ? ' · ?' : '') + extras;
}

export function modeKey(m: ModeSpec): string {
  switch (m.kind) {
    case 'time':
      return `time ${m.seconds}`;
    case 'words':
      return `words ${m.count}`;
    case 'quote':
      return `quote ${m.length}`;
    case 'custom':
      return 'custom';
    case 'drill':
      return 'drill';
  }
}

export function modeLabel(m: ModeSpec): string {
  switch (m.kind) {
    case 'time':
      return `${m.seconds} s`;
    case 'words':
      return `${m.count} words`;
    case 'quote':
      return `quote (${m.length})`;
    case 'custom':
      return 'custom text';
    case 'drill':
      return `drill: ${m.label}`;
  }
}

/** Sessions comparable for personal bests: same language, mode and settings. */
export function pbKey(s: Pick<SessionRecord, 'lang' | 'mode' | 'punctuation' | 'numbers' | 'poolSize'>): string {
  return `${s.lang}|${modeKey(s.mode)}|${s.punctuation ? 'p' : ''}${s.numbers ? 'n' : ''}|${s.poolSize ?? ''}`;
}

export function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60 ? `${s % 60} s` : ''}`.trim();
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function fmtDate(ts: number): string {
  return new Date(ts).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export const pct = (x: number) => `${Math.round(x * 100)} %`;
