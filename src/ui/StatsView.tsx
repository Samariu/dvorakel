import { useMemo, useState } from 'react';
import { activityByDay } from '../App';
import { deleteSession } from '../data/db';
import type { ChartLayers, Settings, StatsLayers } from '../data/settings';
import { addDays, dateKey, type StreakState } from '../streak/streak';
import type { SessionRecord } from '../types';
import { practiceBuckets } from '../analysis/progress';
import { Calendar, LineChart, type CalendarDay, type Series } from './charts';
import { fmtDate, fmtDuration, modeKey, modeLabel, sessionLabel, testType } from './format';

interface Props {
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  sessions: SessionRecord[];
  streak: StreakState;
  onChanged: () => void;
}

type LangFilter = 'all' | 'en' | 'de';
type KindFilter = 'tests' | 'drills' | 'all';

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function rolling(values: number[], n: number): (number | null)[] {
  return values.map((_, i) => (i + 1 < Math.min(n, 3) ? null : Math.round(mean(values.slice(Math.max(0, i - n + 1), i + 1)) * 10) / 10));
}

const LAYER_BY_NAME: Record<string, keyof ChartLayers> = { 'average of 10': 'avg10', 'average of 100': 'avg100' };

/** Shade of `base` mixed toward the card background; level 0 is full colour. */
function fade(base: string, level: number): string {
  const pct = [100, 45, 25][level];
  return pct === 100 ? base : `color-mix(in srgb, ${base} ${pct}%, var(--surface))`;
}

/**
 * Sessions as dots plus running averages as lines, all in one hue. As on
 * Monkeytype, the most aggregated visible layer gets the full colour and each
 * finer layer is drawn paler, so the long-term trend stays on top visually.
 */
function layeredSeries(name: string, values: number[], l: ChartLayers, format: (v: number) => string): Series[] {
  const base = 'var(--series-1)';
  const avg10Level = l.avg100 ? 1 : 0;
  const dotLevel = (l.avg100 ? 1 : 0) + (l.avg10 ? 1 : 0);
  return [
    { name, color: fade(base, dotLevel), values, dots: true, dotRadius: 3, hidden: !l.sessions, format },
    { name: 'average of 10', color: fade(base, avg10Level), values: rolling(values, 10), hidden: !l.avg10, format },
    { name: 'average of 100', color: base, values: rolling(values, 100), hidden: !l.avg100, format },
  ];
}

const PB_MODES = ['time 15', 'time 30', 'time 60', 'time 120', 'words 10', 'words 25', 'words 50', 'words 100'];

export function StatsView({ settings, update, sessions, streak, onChanged }: Props) {
  const [lang, setLang] = useState<LangFilter>('en');
  /** How many recent sessions the average tiles cover (compared with the same number before them). */
  const [win, setWin] = useState<10 | 100>(100);
  const [kind, setKind] = useState<KindFilter>('tests');
  /** Only this kind of test (null: all of them). */
  const [type, setType] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  // Everything you started (incl. abandoned) in the current language and session type…
  const inScope = useMemo(
    () =>
      sessions
        .filter((s) => lang === 'all' || s.lang === lang)
        .filter((s) => kind === 'all' || (kind === 'drills') === (s.mode.kind === 'drill'))
        .sort((a, b) => a.startedAt - b.startedAt),
    [sessions, lang, kind],
  );
  /** Kinds of test in your last 100, most frequent first. */
  const types = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of inScope.slice(-100)) if (s.mode.kind !== 'drill') n.set(testType(s), (n.get(testType(s)) ?? 0) + 1);
    return [...n].filter(([t, c]) => c >= 3 && !t.includes('?')).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t]) => t);
  }, [inScope]);
  const activeType = type !== null && types.includes(type) ? type : null;
  // …narrowed to one kind of test…
  const scoped = useMemo(() => (activeType ? inScope.filter((s) => testType(s) === activeType) : inScope), [inScope, activeType]);
  // …and only what you finished: speed, accuracy and bests come from these.
  const filtered = useMemo(() => scoped.filter((s) => !s.abandoned), [scoped]);
  const completedAll = useMemo(() => sessions.filter((s) => !s.abandoned), [sessions]);

  const today = dateKey(new Date());
  const startedToday = scoped.filter((s) => s.dateKey === today);
  const completedToday = startedToday.filter((s) => !s.abandoned).length;
  const completionRate = scoped.length ? Math.round((100 * filtered.length) / scoped.length) : null;

  const wpms = filtered.map((s) => s.wpm);
  const accs = filtered.map((s) => s.acc);
  const lastN = filtered.slice(-win);
  const prevN = filtered.slice(-2 * win, -win);
  const avgWpm = mean(lastN.map((s) => s.wpm));
  const avgAcc = mean(lastN.map((s) => s.acc));
  /** Change vs the sessions before, e.g. "+3 vs previous 100" (fewer if there aren't that many). */
  const vsPrev = (now: number, prev: number, unit = '', decimals = 0) => {
    const d = (now - prev).toFixed(decimals);
    return `${Number(d) >= 0 ? '+' : ''}${d}${unit} vs previous ${prevN.length}`;
  };
  const totalMs = filtered.reduce((a, s) => a + s.durationMs, 0);
  const best = filtered.reduce<SessionRecord | null>((b, s) => (!b || s.wpm > b.wpm ? s : b), null);

  const calendar = useMemo(() => buildCalendar(sessions, streak), [sessions, streak]);

  const pbs = useMemo(() => {
    const rows: { mode: string; en?: SessionRecord; de?: SessionRecord }[] = [];
    for (const m of PB_MODES) {
      const row: { mode: string; en?: SessionRecord; de?: SessionRecord } = { mode: m };
      for (const l of ['en', 'de'] as const) {
        for (const s of completedAll) {
          if (s.lang === l && modeKey(s.mode) === m && !s.punctuation && !s.numbers && (!row[l] || s.wpm > row[l]!.wpm)) row[l] = s;
        }
      }
      if (row.en || row.de) rows.push(row);
    }
    return rows;
  }, [completedAll]);

  const history = [...scoped].reverse().slice(0, showAll ? undefined : 25);

  const layers = settings.statsLayers;
  const toggle =
    <C extends keyof StatsLayers>(chart: C) =>
    (name: string) => {
      const key = (name === 'targets' ? 'targets' : LAYER_BY_NAME[name] ?? 'sessions') as keyof StatsLayers[C];
      const cur = layers[chart];
      update({ statsLayers: { ...layers, [chart]: { ...cur, [key]: !cur[key] } } });
    };

  const remove = async (id?: number) => {
    if (id === undefined || !confirm('Delete this session from your history?')) return;
    await deleteSession(id);
    onChanged();
  };

  return (
    <div>
      <h2 className="page-title">Statistics</h2>
      <p className="page-sub">
        Every test and drill you start is stored in this browser, including ones you restart or leave before the end
        (marked <i>abandoned</i>). Those count for your weak spots but not for speed, accuracy, bests or the streak.
        Export a backup in Settings.
      </p>

      <div className="filters">
        <div className="seg" role="group" aria-label="Language filter">
          {(['en', 'de', 'all'] as LangFilter[]).map((l) => (
            <button key={l} className={lang === l ? 'on' : ''} onClick={() => setLang(l)}>
              {l === 'all' ? 'both languages' : l.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Averages over">
          {([10, 100] as const).map((n) => (
            <button key={n} className={win === n ? 'on' : ''} onClick={() => setWin(n)}>
              last {n}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Session type filter">
          {(['tests', 'drills', 'all'] as KindFilter[]).map((k) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
              {k}
            </button>
          ))}
        </div>
      </div>

      {types.length > 1 && (
        <div className="filters">
          <div className="seg" role="group" aria-label="Kind of test" title="Speeds of different kinds of test can't be compared. Pick one to see your real progress.">
            {[null, ...types].map((t) => (
              <button key={t ?? 'all'} className={activeType === t ? 'on' : ''} onClick={() => setType(t)}>
                {t ?? 'all kinds'}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="tiles">
        <Tile
          label={`${kind === 'all' ? 'sessions' : kind} completed / started`}
          value={`${filtered.length.toLocaleString()} / ${scoped.length.toLocaleString()}`}
          delta={
            completionRate === null
              ? undefined
              : `${completionRate}% · today ${completedToday} / ${startedToday.length}`
          }
        />
        <Tile label="time typed" value={fmtDuration(totalMs)} />
        <Tile
          label={`avg wpm, last ${win}`}
          value={filtered.length ? String(Math.round(avgWpm)) : '–'}
          delta={prevN.length ? vsPrev(avgWpm, mean(prevN.map((s) => s.wpm))) : undefined}
        />
        <Tile label="best wpm" value={best ? String(Math.round(best.wpm)) : '–'} delta={best ? modeLabel(best.mode) : undefined} />
        <Tile
          label={`avg accuracy, last ${win}`}
          value={filtered.length ? `${Math.round(avgAcc)}%` : '–'}
          delta={prevN.length ? vsPrev(avgAcc, mean(prevN.map((s) => s.acc)), ' pts', 1) : undefined}
        />
        {settings.streakEnabled && (
          <Tile label="streak" value={`${streak.current} d`} delta={`best ${streak.best} d · ${streak.freezes} freeze${streak.freezes === 1 ? '' : 's'}`} />
        )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Speed per session</h3>
        <p className="sub">Horizontal lines are your targets ({settings.targets.join(' and ')} wpm).</p>
        <LineChart
          ariaLabel="WPM per session"
          height={240}
          xLabels={filtered.map((s) => `${fmtDate(s.startedAt)} · ${s.lang.toUpperCase()} · ${sessionLabel(s)}`)}
          xTicks={(i) =>
            sameDay(filtered) ? `#${i + 1}` : new Date(filtered[i].startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'numeric' })
          }
          refLines={settings.targets.map((t) => ({ value: t, label: `${t} wpm` }))}
          refLinesHidden={!layers.speed.targets}
          onToggle={toggle('speed')}
          series={layeredSeries('wpm', wpms, layers.speed, (v) => String(Math.round(v)))}
        />
      </div>

      <PracticeTimeCard sessions={sessions.filter((s) => lang === 'all' || s.lang === lang)} />

      <div className="grid" style={{ marginBottom: 16 }}>
        <div className="card">
          <h3>Accuracy per session</h3>
          <p className="sub">Share of keystrokes that were right the first time.</p>
          <LineChart
            ariaLabel="Accuracy per session"
            height={180}
            // Accuracy lives near the top; start at 80% so differences are visible,
            // but extend downward if a session dips below that so it isn't clipped.
            yMin={Math.min(80, ...accs)}
            yMax={100}
            xLabels={filtered.map((s) => `${fmtDate(s.startedAt)} · ${sessionLabel(s)}`)}
            onToggle={toggle('accuracy')}
            series={layeredSeries('accuracy', accs, layers.accuracy, (v) => `${v}%`)}
          />
        </div>
        <div className="card">
          <h3>Practice calendar</h3>
          <p className="sub">Minutes typed per day, last 26 weeks (both languages).</p>
          <Calendar
            weeks={calendar}
            label={(d) => `${d.key}: ${Math.round(d.minutes * 10) / 10} min${d.frozen ? ' (freeze used)' : ''}`}
          />
        </div>
      </div>

      <div className="grid" style={{ marginBottom: 16 }}>
        <div className="card">
          <h3>Personal bests</h3>
          <p className="sub">Plain words without punctuation or numbers.</p>
          {pbs.length === 0 ? (
            <div className="empty">No time or word tests yet.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>mode</th>
                  <th className="num">EN</th>
                  <th className="num">DE</th>
                </tr>
              </thead>
              <tbody>
                {pbs.map((r) => (
                  <tr key={r.mode}>
                    <td>{r.mode.startsWith('time') ? `${r.mode.slice(5)} s` : `${r.mode.slice(6)} words`}</td>
                    <td className="num" title={r.en ? `${Math.round(r.en.acc)}% · ${fmtDate(r.en.startedAt)}` : undefined}>
                      {r.en ? Math.round(r.en.wpm) : '–'}
                    </td>
                    <td className="num" title={r.de ? `${Math.round(r.de.acc)}% · ${fmtDate(r.de.startedAt)}` : undefined}>
                      {r.de ? Math.round(r.de.wpm) : '–'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card">
        <h3>History</h3>
        {history.length === 0 ? (
          <div className="empty">No sessions yet. Go type something!</div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>when</th>
                  <th>lang</th>
                  <th>mode</th>
                  <th className="num">wpm</th>
                  <th className="num">raw</th>
                  <th className="num">acc</th>
                  <th className="num">time</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {history.map((s) => (
                  <tr key={s.id ?? s.startedAt} className={s.abandoned ? 'abandoned' : undefined}>
                    <td>{fmtDate(s.startedAt)}</td>
                    <td>{s.lang.toUpperCase()}</td>
                    <td>
                      {sessionLabel(s)}
                      {s.punctuation ? ' · punct.' : ''}
                      {s.numbers ? ' · num.' : ''}
                      {s.noBackspace ? ' · no ⌫' : ''}
                      {s.abandoned && <span className="tag">abandoned</span>}
                    </td>
                    {/* Speed over a partial run of a few keys is noise, not a result. */}
                    <td className="num">{s.abandoned ? '–' : Math.round(s.wpm)}</td>
                    <td className="num">{s.abandoned ? '–' : Math.round(s.raw)}</td>
                    <td className="num">{Math.round(s.acc)}%</td>
                    <td className="num">{fmtDuration(s.durationMs)}</td>
                    <td className="num">
                      <button className="btn small danger" onClick={() => remove(s.id)} aria-label="Delete session">
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {scoped.length > 25 && (
          <button className="btn small" style={{ marginTop: 8 }} onClick={() => setShowAll(!showAll)}>
            {showAll ? 'show fewer' : `show all ${scoped.length}`}
          </button>
        )}
      </div>
    </div>
  );
}

function sameDay(s: SessionRecord[]): boolean {
  return s.length > 0 && s[0].dateKey === s[s.length - 1].dateKey;
}

function Tile({ label, value, delta }: { label: string; value: string; delta?: string }) {
  return (
    <div className="tile">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {delta && <div className="delta">{delta}</div>}
    </div>
  );
}

function buildCalendar(sessions: SessionRecord[], streak: StreakState): CalendarDay[][] {
  const act = activityByDay(sessions);
  const frozen = new Set(streak.frozenDays);
  const today = dateKey(new Date());
  const dow = (new Date().getDay() + 6) % 7; // Monday = 0
  const start = addDays(today, -(dow + 25 * 7));
  const weeks: CalendarDay[][] = [];
  for (let w = 0; w < 26; w++) {
    const col: CalendarDay[] = [];
    for (let d = 0; d < 7; d++) {
      const key = addDays(start, w * 7 + d);
      col.push({ key, minutes: (act.get(key)?.seconds ?? 0) / 60, frozen: frozen.has(key), inRange: key <= today });
    }
    weeks.push(col);
  }
  return weeks;
}

const fmtHours = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')} h`);

/** Speed and accuracy over hours practised instead of over sessions. */
function PracticeTimeCard({ sessions }: { sessions: SessionRecord[] }) {
  const { sizeMin, buckets } = useMemo(() => practiceBuckets(sessions), [sessions]);
  if (buckets.filter((b) => b.tests > 0).length < 3) return null;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3>Progress per practice time</h3>
      <p className="sub">
        Average speed of your tests per {fmtHours(sizeMin)} of practice (tests, drills and abandoned tests all count as practice). Gaps
        between days don't stretch the curve, so plateaus and progress per hour show honestly.
      </p>
      <LineChart
        ariaLabel="Speed per practice time"
        height={200}
        xLabels={buckets.map(
          (b) => `${fmtHours(b.untilMin - sizeMin)}–${fmtHours(b.untilMin)} practised · ${b.tests} test${b.tests === 1 ? '' : 's'}${b.acc !== null ? ` · ${Math.round(b.acc)}% acc` : ''}`,
        )}
        xTicks={(i) => fmtHours(buckets[i].untilMin)}
        series={[{ name: 'wpm', color: 'var(--series-1)', values: buckets.map((b) => b.wpm), format: (v) => String(Math.round(v)) }]}
      />
    </div>
  );
}
