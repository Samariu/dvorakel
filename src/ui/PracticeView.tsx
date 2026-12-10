import { useMemo } from 'react';
import type { ActiveDrill } from '../App';
import { candidatesFor, mixupTarget, smartTargets, targetLabel, toTarget } from '../analysis/drills';
import { mixups, type Mixup } from '../analysis/mixups';
import { drillEffects, type DrillEffect, type PeriodStat } from '../analysis/progress';
import { MIN_SAMPLES, weaknessReport, type StatKind, type Weakness } from '../analysis/weakness';
import type { Settings } from '../data/settings';
import type { SessionRecord } from '../types';

interface Props {
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  sessions: SessionRecord[] | null;
  onStart: (d: ActiveDrill) => void;
}

const SECTIONS: { kind: StatKind; title: string; sub: string; unit: string }[] = [
  { kind: 'bigrams', title: 'Letter pairs', sub: 'Time from the first to the second letter. Usually the biggest lever for speed.', unit: 'ms' },
  { kind: 'trigrams', title: 'Letter triples', sub: 'Time across three letters, e.g. “sch”, “the”, “ung”.', unit: 'ms' },
  { kind: 'chars', title: 'Characters', sub: 'Time to reach each character and how often it is missed.', unit: 'ms' },
  { kind: 'words', title: 'Words', sub: 'Average time per character within the word.', unit: 'ms/char' },
  {
    kind: 'transitions',
    title: 'Word transitions',
    sub: 'Last letter → space → first letter of the next word, e.g. “e␣t”. Mistakes include a letter typed instead of the space.',
    unit: 'ms',
  },
];

const SHOW = 10;

/** ms per 1000 chars → seconds, e.g. "1.2 s". */
const fmtCost = (ms: number) => (ms >= 95 ? `${(ms / 1000).toFixed(1)} s` : `${Math.max(1, Math.round(ms))} ms`);
const MIN_KEYSTROKES = 400;

export function PracticeView({ settings, update, sessions, onStart }: Props) {
  const lang = settings.lang;
  const report = useMemo(() => {
    if (!sessions) return null;
    return weaknessReport(sessions.filter((s) => s.lang === lang), lang);
  }, [sessions, lang]);

  const effects = useMemo(() => (sessions ? drillEffects(sessions.filter((s) => s.lang === lang)) : []), [sessions, lang]);
  const mix = useMemo(() => (sessions ? mixups(sessions, lang) : []), [sessions, lang]);

  if (!report) return <div className="empty">Loading…</div>;

  const langName = lang === 'de' ? 'German' : 'English';
  const smart = smartTargets(report, mix);
  const enough = report.keystrokes >= MIN_KEYSTROKES;

  const start = (label: string, targets: ReturnType<typeof toTarget>[]) => {
    const usable = targets.filter((t) => candidatesFor(lang, t).length > 0);
    if (usable.length) onStart({ label, targets: usable });
  };

  return (
    <div>
      <h2 className="page-title">Practice · {langName}</h2>
      <p className="page-sub">
        Based on your last {report.sessions} {langName} session{report.sessions === 1 ? '' : 's'}
        {report.abandoned > 0 && ` (${report.abandoned} of them abandoned)`}, {report.keystrokes.toLocaleString()} keystrokes. Recent sessions count more; drills don't count, because repeated items look faster there than in normal text. Ranked by the time an item costs you in everyday text: how often it occurs × how much slower (or more error-prone) it is than your typical item.
        Switch EN/DE in the header.
      </p>

      {!enough && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3>Not enough data yet</h3>
          <p className="sub" style={{ margin: 0 }}>
            Do a few normal tests first ({report.keystrokes} of ~{MIN_KEYSTROKES} keystrokes). The lists below fill in as data arrives,
            but they are noisy until then.
          </p>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Smart drill</h3>
        <p className="sub">A mix of your weakest letter pairs, triples, words and characters, written as real words.</p>
        <div className="smart">
          <div className="targets">{smart.length ? smart.map(targetLabel).join('  ') : 'nothing yet'}</div>
          <div className="seg" role="group" aria-label="Drill length">
            {[25, 50, 100].map((n) => (
              <button key={n} className={settings.drillLength === n ? 'on' : ''} onClick={() => update({ drillLength: n })}>
                {n} words
              </button>
            ))}
          </div>
          <button className="btn primary" disabled={smart.length === 0} onClick={() => start('smart mix', smart)}>
            Start smart drill
          </button>
        </div>
      </div>

      <MixupCard
        mix={mix}
        onDrill={(ms) => start(ms.length === 1 ? `mix-up ${targetLabel(mixupTarget(ms[0]))}` : 'top mix-ups', ms.map(mixupTarget))}
      />

      <div className="grid">
        {SECTIONS.map((sec) => {
          const items = report[sec.kind].slice(0, SHOW);
          return (
            <div className="card" key={sec.kind}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'start' }}>
                <div>
                  <h3>{sec.title}</h3>
                  <p className="sub">{sec.sub}</p>
                </div>
                <button
                  className="btn small"
                  disabled={items.length === 0}
                  onClick={() => start(`top ${sec.title.toLowerCase()}`, items.slice(0, 5).map(toTarget))}
                >
                  Drill top 5
                </button>
              </div>
              {items.length === 0 ? (
                <div className="empty">No item has enough samples yet.</div>
              ) : (
                <WeaknessTable items={items} unit={sec.unit} onDrill={(w) => start(targetLabel(toTarget(w)), [toTarget(w)])} />
              )}
            </div>
          );
        })}
      </div>

      {effects.length > 0 && <DrillEffectCard effects={effects} />}
    </div>
  );
}

function MixupCard({ mix, onDrill }: { mix: Mixup[]; onDrill: (m: Mixup[]) => void }) {
  const shown = mix.slice(0, 6);
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'start' }}>
        <div>
          <h3>Mix-ups</h3>
          <p className="sub">
            Letters you hit instead of each other on the first try, in your last 100 tests (typing the next letter too early is left
            out: that is timing, not a mix-up). The drill uses word pairs that differ only in these letters, like “hot / hat”, and
            words that contain both.
          </p>
        </div>
        <button className="btn small" disabled={shown.length === 0} onClick={() => onDrill(shown.slice(0, 3))}>
          Drill top 3
        </button>
      </div>
      {shown.length === 0 ? (
        <div className="empty">No letter mix-up has come up at least 3 times yet.</div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>letters</th>
                <th className="num" title="wanted → typed">
                  one way
                </th>
                <th className="num" title="wanted → typed">
                  other way
                </th>
                <th className="num" title="Mix-ups per 1000 letters typed">
                  per 1k letters
                </th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((m) => (
                <tr key={m.key}>
                  <td className="key">{targetLabel(mixupTarget(m))}</td>
                  <td className="num">{`${m.key[0]}→${m.key[1]} ${m.ab}`}</td>
                  <td className="num">{`${m.key[1]}→${m.key[0]} ${m.ba}`}</td>
                  <td className="num">{m.rate.toFixed(1)}</td>
                  <td className="num">
                    <button className="btn small" onClick={() => onDrill([m])} aria-label={`Drill ${m.key[0]} and ${m.key[1]}`}>
                      drill
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const fmtRel = (p: PeriodStat) => (p.rel === null ? '–' : `${p.rel >= 1 ? '+' : ''}${Math.round((p.rel - 1) * 100)} %`);

function DrillEffectCard({ effects }: { effects: DrillEffect[] }) {
  const shown = effects.slice(0, 15);
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h3>Did the drills help?</h3>
      <p className="sub">
        Each drilled item in normal tests, before its first drill versus after. Speed is compared with your average in the same period,
        so general progress doesn't count as a drill effect. Careful: items get drilled because they were at their worst, so some of them
        would look better afterwards even without drilling (regression to the mean). Look at the overall picture, not single rows.
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>item</th>
              <th className="num">drills</th>
              <th className="num" title="Speed vs. your average, before the first drill">before</th>
              <th className="num" title="Speed vs. your average, after the first drill">after</th>
              <th className="num">errors before → after</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => (
              <tr key={`${e.kind}:${e.key}`}>
                <td className="key">{targetLabel(e.target)}</td>
                <td className="num">{e.drills}</td>
                <td className="num">{e.before.samples >= MIN_SAMPLES[e.kind] ? fmtRel(e.before) : 'too few'}</td>
                <td className="num">
                  {e.ready ? fmtRel(e.after) : `waiting (${e.after.samples}/${MIN_SAMPLES[e.kind]} seen)`}
                </td>
                <td className="num">
                  {e.ready ? `${Math.round(e.before.errRate * 100)} → ${Math.round(e.after.errRate * 100)} %` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function WeaknessTable({ items, unit, onDrill }: { items: Weakness[]; unit: string; onDrill: (w: Weakness) => void }) {
  const maxSlow = Math.max(...items.map((w) => w.slowness), 1.01);
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>item</th>
            <th className="num" title="Time lost per 1000 characters of everyday text (frequency × extra time, mistakes included)">
              lost /1k chars
            </th>
            <th className="num">{unit}</th>
            <th className="num">vs. typical</th>
            <th className="num">errors</th>
            <th className="num">seen</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((w) => {
            const rel = Math.round((w.slowness - 1) * 100);
            return (
              <tr key={w.key}>
                <td className="key">{w.key.replace(/ /g, '␣')}</td>
                <td className="num" title={`occurs ${w.perK < 0.1 ? '<0.1' : w.perK.toFixed(1)}× per 1000 characters`}>
                  {fmtCost(w.cost)}
                </td>
                <td className="num">{Math.round(w.ms)}</td>
                <td className="num">
                  <span className="bar-cell">
                    {rel > 0 ? `+${rel}` : rel} %
                    <span className="bar" style={{ width: Math.max(2, (Math.max(0, w.slowness - 1) / (maxSlow - 1)) * 40) }} />
                  </span>
                </td>
                <td className="num">{Math.round(w.errRate * 100)} %</td>
                <td className="num">{Math.round(w.samples)}</td>
                <td className="num">
                  <button className="btn small" onClick={() => onDrill(w)} aria-label={`Drill ${w.key}`}>
                    drill
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
