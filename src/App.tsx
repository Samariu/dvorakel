import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { quoteUsage } from './content/generator';
import { allSessions, flushAbandoned, saveSession } from './data/db';
import { loadSettings, saveSettings, touchSettings, type Settings } from './data/settings';
import { useSync } from './data/useSync';
import { computeStreak, dateKey, type DayActivity } from './streak/streak';
import type { DrillTarget, Lang, SessionRecord } from './types';
import { TestView } from './ui/TestView';
import { stubbornItems } from './analysis/stubborn';
import { PracticeView } from './ui/PracticeView';
import { StatsView } from './ui/StatsView';
import { SettingsView } from './ui/SettingsView';
import { StreakChip } from './ui/StreakChip';

type Tab = 'test' | 'practice' | 'stats' | 'settings';

export interface ActiveDrill {
  label: string;
  targets: DrillTarget[];
  /** Repeat round: these exact words (or word pairs) a few times each, instead of generated text. */
  items?: string[];
}

const TABS: { id: Tab; label: string }[] = [
  { id: 'test', label: 'Test' },
  { id: 'practice', label: 'Practice' },
  { id: 'stats', label: 'Stats' },
  { id: 'settings', label: 'Settings' },
];

export function activityByDay(sessions: SessionRecord[]): Map<string, DayActivity> {
  const m = new Map<string, DayActivity>();
  for (const s of sessions) {
    if (s.abandoned) continue;
    const a = m.get(s.dateKey) ?? { seconds: 0, tests: 0 };
    a.seconds += s.durationMs / 1000;
    a.tests += 1;
    m.set(s.dateKey, a);
  }
  return m;
}

export function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [sessions, setSessions] = useState<SessionRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('test');
  const [drill, setDrill] = useState<ActiveDrill | null>(null);


  const reload = useCallback(() => {
    flushAbandoned()
      .catch(() => {
        // Keep them parked; the next start tries again.
      })
      .then(allSessions)
      .then(setSessions)
      .catch((e: unknown) => {
        setLoadError(String(e));
        setSessions([]);
      });
  }, []);

  useEffect(reload, [reload]);

  // Sync with the Pi (if configured): pulled sessions reload the list,
  // newer settings from another browser replace ours.
  const sync = useSync((o) => {
    if (o.changed) reload();
    if (o.settings) setSettings(o.settings);
  });
  const { run: syncRun, soon: syncSoon } = sync;
  const syncedOnce = useRef(false);
  useEffect(() => {
    if (sessions !== null && !syncedOnce.current) {
      syncedOnce.current = true;
      syncRun();
    }
  }, [sessions, syncRun]);

  const update = useCallback(
    (patch: Partial<Settings>) => {
      setSettings((s) => {
        const next = { ...s, ...patch };
        saveSettings(next);
        return next;
      });
      touchSettings();
      syncSoon();
    },
    [syncSoon],
  );

  const dataChanged = useCallback(() => {
    reload();
    syncRun();
  }, [reload, syncRun]);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = settings.theme;
  }, [settings.theme]);

  const onSaved = useCallback(async (rec: SessionRecord) => {
    try {
      const id = await saveSession(rec);
      setSessions((s) => [...(s ?? []), { ...rec, id }]);
      syncRun();
    } catch (e) {
      setLoadError(`Could not save the session: ${String(e)}`);
      setSessions((s) => [...(s ?? []), rec]);
    }
  }, [syncRun]);

  const completed = useMemo(() => (sessions ?? []).filter((s) => !s.abandoned), [sessions]);
  const usedQuotes = useMemo(() => quoteUsage(sessions ?? []), [sessions]);
  const stubborn = useMemo(() => stubbornItems(completed, settings.lang), [completed, settings.lang]);

  const today = dateKey(new Date());
  const streak = useMemo(
    () => computeStreak(activityByDay(sessions ?? []), settings.goals, today),
    [sessions, settings.goals, today],
  );

  const setLang = (lang: Lang) => {
    if (lang === settings.lang) return;
    setDrill(null);
    update({ lang });
  };

  const startDrill = (d: ActiveDrill) => {
    setDrill(d);
    setTab('test');
  };

  return (
    <div className="app" style={{ '--type-size': `${settings.typingSize}rem` } as CSSProperties}>
      <header className="header">
        <div className="logo" title="Dvorak + Orakel: it tells you what to practise">
          <span>
            dvorakel<span className="dot">.</span>
          </span>
          <small>finds your weak spots</small>
        </div>
        <nav className="tabs" aria-label="Main">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="seg" role="group" aria-label="Language">
          {(['en', 'de'] as Lang[]).map((l) => (
            <button key={l} className={settings.lang === l ? 'on' : ''} onClick={() => setLang(l)} aria-pressed={settings.lang === l}>
              {l.toUpperCase()}
            </button>
          ))}
        </div>
        {settings.streakEnabled && <StreakChip streak={streak} />}
      </header>

      {loadError && <p className="notice">⚠ {loadError}</p>}

      <main>
        {/* Wait for the history, so the first quote isn't one you already typed. */}
        {tab === 'test' && sessions !== null && (
          <TestView
            usedQuotes={usedQuotes}
            stubborn={stubborn}
            settings={settings}
            update={update}
            sessions={completed}
            drill={drill}
            setDrill={setDrill}
            clearDrill={() => setDrill(null)}
            onSaved={onSaved}
          />
        )}
        {tab === 'practice' && <PracticeView settings={settings} update={update} sessions={sessions} onStart={startDrill} />}
        {tab === 'stats' && <StatsView settings={settings} update={update} sessions={sessions ?? []} streak={streak} onChanged={dataChanged} />}
        {tab === 'settings' && <SettingsView settings={settings} update={update} onDataChanged={dataChanged} sync={sync} />}
      </main>

      <footer className="footer">
        Dvorakel · data stays in your browser (and on your own sync server, if you set one up) · word lists from OpenSubtitles frequencies (CC BY-SA 4.0), texts from Project
        Gutenberg, everyday sentences from Tatoeba (CC BY 2.0 FR)
      </footer>
    </div>
  );
}
