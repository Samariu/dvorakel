import { useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveDrill } from '../App';
import { REPEATS, stillWrong } from '../analysis/drills';
import { wordCore } from '../analysis/extract';
import { coachTips } from '../analysis/coach';
import { fatigue } from '../analysis/progress';
import type { RoundPlan } from '../analysis/round';
import { REPEAT_LABEL } from '../analysis/stubborn';
import { isTyping } from '../engine/metrics';
import { K_CHAR, K_MISSED_SPACE, K_SKIPPED_SPACE } from '../types';
import type { SessionRecord } from '../types';
import { LineChart } from './charts';
import { fmtDuration, pbKey, sessionLabel } from './format';

interface Props {
  result: SessionRecord;
  sessions: SessionRecord[];
  drill: ActiveDrill | null;
  /** The round to repeat the mistakes of this test in. */
  round: RoundPlan;
  onNext: () => void;
  /** Start a round that repeats these words (or word pairs), with `extras` once each in between. */
  onRepeat: (items: string[], extras?: string[]) => void;
  onExitDrill: () => void;
}

/**
 * Very short tests are not stored (their speed is noise). Repeat rounds are,
 * even when short: what is still wrong in them becomes a stubborn word.
 */
export const worthSaving = (r: SessionRecord) =>
  r.ks.filter(isTyping).length >= 5 && (r.durationMs >= 2000 || (r.mode.kind === 'drill' && r.mode.label === REPEAT_LABEL));

/** Keys and buttons are inactive this long after a test, so typing on past the end doesn't start the next one. */
export const RESULT_LOCK_MS = 1000;

export function ResultsView({ result: r, sessions, drill, round, onNext, onRepeat, onExitDrill }: Props) {
  const [locked, setLocked] = useState(true);
  const primaryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const id = setTimeout(() => setLocked(false), RESULT_LOCK_MS);
    return () => clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!locked) primaryRef.current?.focus({ preventScroll: true });
  }, [locked]);
  const saved = worthSaving(r);
  const previousBest = useMemo(() => {
    if (r.mode.kind === 'drill') return null;
    const key = pbKey(r);
    const prev = sessions.filter((s) => s.startedAt !== r.startedAt && pbKey(s) === key);
    return prev.length ? Math.max(...prev.map((s) => s.wpm)) : null;
  }, [r, sessions]);
  const isPb = saved && r.mode.kind !== 'drill' && (previousBest === null ? false : r.wpm > previousBest);

  const missed = useMemo(() => {
    const out = new Map<string, number>();
    r.typed.forEach((t, i) => {
      const w = r.words[i];
      if (w !== undefined && t !== w && i < r.typed.length - 1) {
        const k = wordCore(w) || w;
        out.set(k, (out.get(k) ?? 0) + 1);
      }
    });
    // Words that were corrected also count as mistakes.
    for (const k of r.ks) {
      const [, wi, ci, kind, ch] = k;
      const w = r.words[wi];
      const wrongChar = kind === K_CHAR && w !== undefined && (ci >= w.length || w[ci] !== ch);
      if (w !== undefined && (wrongChar || kind === K_MISSED_SPACE || kind === K_SKIPPED_SPACE)) {
        const key = wordCore(w) || w;
        if (!out.has(key)) out.set(key, 1);
      }
    }
    return [...out.keys()];
  }, [r]);

  const repeatItems = round.items;
  const still = useMemo(() => stillWrong(r.words, r.typed, r.ks), [r]);
  const tired = useMemo(
    () => (saved && r.mode.kind !== 'drill' ? fatigue([...sessions.filter((s) => s.startedAt !== r.startedAt), r]) : null),
    [saved, r, sessions],
  );
  const tips = useMemo(() => (saved ? coachTips(r, sessions) : []), [saved, r, sessions]);
  const repeatRound = !!drill?.items;

  const xLabels = r.wpmSeries.map((_, i) => `${i + 1} s`);
  const { chars } = r;

  return (
    <div>
      <div className="results">
        <div>
          <div className="big-stat">
            <div className="label">wpm{isPb && <span className="pb-badge">new best</span>}</div>
            <div className="value" data-testid="result-wpm">
              {Math.round(r.wpm)}
            </div>
          </div>
          <div className="big-stat" style={{ marginTop: 12 }}>
            <div className="label">accuracy</div>
            <div className="value">{Math.round(r.acc)}%</div>
          </div>
        </div>
        <div className="card">
          <LineChart
            ariaLabel="Speed over the test"
            height={200}
            xLabels={xLabels}
            xTicks={(i) => String(i + 1)}
            series={[
              { name: 'wpm', color: 'var(--series-1)', values: r.wpmSeries, format: (v) => String(Math.round(v)) },
              { name: 'raw', color: 'var(--muted)', values: r.rawSeries, format: (v) => String(Math.round(v)) },
              {
                name: 'errors',
                color: 'var(--error)',
                dots: true,
                values: r.errSeries.map((e, i) => (e > 0 ? Math.max(4, r.rawSeries[i] ?? 0) : null)),
                format: () => '',
              },
            ]}
          />
          <div className="notice" style={{ marginTop: 4 }}>
            Red dots mark seconds with mistakes (
            {r.errSeries.reduce((a, b) => a + b, 0)} wrong keystrokes in total).
          </div>
        </div>
        <div className="small-stats">
          <Stat label="test" value={`${r.lang.toUpperCase()} · ${sessionLabel(r)}`} />
          <Stat label="raw" value={String(Math.round(r.raw))} />
          <Stat label="consistency" value={`${Math.round(r.consistency)}%`} />
          <Stat
            label="characters"
            value={`${chars.correct}/${chars.incorrect}/${chars.extra}/${chars.missed}`}
            title="correct / incorrect / extra / missed"
          />
          <Stat label="time" value={fmtDuration(r.durationMs)} />
          {previousBest !== null && <Stat label="previous best" value={String(Math.round(previousBest))} />}
          {r.noBackspace && <Stat label="mode" value="no backspace" />}
        </div>
        {r.source && (
          <div className="missed-words" style={{ color: 'var(--muted)' }}>
            — {r.source}
          </div>
        )}
        {missed.length > 0 && (
          <div className="missed-words">
            <div className="label" style={{ color: 'var(--muted)', fontSize: '0.8rem', fontFamily: 'var(--font-sans)', marginBottom: 4 }}>
              words with mistakes (they feed into the Practice tab)
            </div>
            {missed.slice(0, 30).map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
        )}
        {repeatRound && repeatItems.length === 0 && <div className="notice">No mistakes this round.</div>}
        {repeatRound && saved && repeatItems.length > 0 && (
          <div className="notice">
            {still.length > 0
              ? `Still wrong at the end: ${still.join(' · ')}. More repeats right now help little, so they come back in repeat rounds on the next days, until each was clean on two different days.`
              : 'Every word was right the last time it came up.'}
          </div>
        )}
        {tips.length > 0 && (
          <ul className="coach" aria-label="Tips for the next test">
            {tips.map((t) => (
              <li key={t.kind}>{t.text}</li>
            ))}
          </ul>
        )}
        {tired && (
          <div className="notice">
            {tired.kind === 'accuracy'
              ? `Your last three tests were ${tired.drop.toFixed(1)} points less accurate than usual.`
              : `Your last three tests were ${Math.round(tired.drop * 100)} % slower than usual for these tests.`}{' '}
            Probably a good moment to stop for today, or at least take a few minutes off: tired practice mostly trains mistakes.
          </div>
        )}
        {!repeatRound && round.review.length + round.contrast.length > 0 && (
          <div className="notice">
            Also in the repeat round:
            {round.review.length > 0 && ` ${round.review.length} stubborn word${round.review.length > 1 ? 's' : ''} from earlier days (${round.review.join(' · ')})`}
            {round.review.length > 0 && round.contrast.length > 0 && ', and'}
            {round.contrast.length > 0 && ` word pairs for your ${round.mixup![0]}/${round.mixup![1]} mix-up (${round.contrast.join(' · ')})`}.
          </div>
        )}
        {!saved && <div className="notice">This test was too short to be saved.</div>}
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 32 }}>
        {repeatItems.length > 0 && !repeatRound ? (
          <>
            <button
              className="btn primary"
              onClick={() => onRepeat(repeatItems, [...round.review, ...round.contrast])}
              title={`Each of these ${REPEATS}× in a short round: ${repeatItems.join(' · ')}`}
              ref={primaryRef}
              disabled={locked}
            >
              Repeat mistakes ({repeatItems.length} × {REPEATS}) <kbd>tab</kbd>
            </button>
            <button className="btn" onClick={onNext} disabled={locked}>
              Skip, {drill ? 'repeat drill' : 'next test'}
            </button>
          </>
        ) : (
          <>
            <button className="btn primary" onClick={onNext} ref={primaryRef} disabled={locked}>
              {drill && !repeatRound ? 'Repeat drill' : 'Next test'} <kbd>tab</kbd>
            </button>
            {repeatItems.length > 0 && (
              <button className="btn" onClick={() => onRepeat(repeatItems)} disabled={locked}>
                Repeat again
              </button>
            )}
          </>
        )}
        {drill && !repeatRound && (
          <button className="btn" onClick={onExitDrill} disabled={locked}>
            Exit drill
          </button>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div title={title}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
    </div>
  );
}
