import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { ActiveDrill } from '../App';
import { drillWords, mistakeItems, repeatWords } from '../analysis/drills';
import { mixIn, REPEAT_LABEL } from '../analysis/stubborn';
import { generateWords, keyOf, pickQuote, POOL_SIZES, quotePoolInfo, splitText } from '../content/generator';
import { stashAbandoned, unstashAbandoned } from '../data/db';
import type { Settings } from '../data/settings';
import { keydownAction, shouldPreventKeydown, textActions, type Action } from '../engine/input';
import { computeResult, missedSpaceWords, wpmChars } from '../engine/metrics';
import { TypingSession } from '../engine/session';
import { dateKey } from '../streak/streak';
import type { ModeSpec, QuoteLength, QuoteSource, SessionRecord } from '../types';
import { RESULT_LOCK_MS, ResultsView, worthSaving } from './ResultsView';

interface Props {
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  sessions: SessionRecord[];
  drill: ActiveDrill | null;
  setDrill: (d: ActiveDrill) => void;
  clearDrill: () => void;
  onSaved: (s: SessionRecord) => void;
  /** Quote key → last used, from all stored sessions (incl. abandoned). */
  usedQuotes: ReadonlyMap<string, number>;
  /** Words still wrong after a repeat round; mixed into time and word tests. */
  stubborn: string[];
}

interface Test {
  session: TypingSession;
  source?: string;
  quoteKey?: string;
  id: number;
  /** Settings and drill the test was built with (they may change before it is stored). */
  settings: Settings;
  drill: ActiveDrill | null;
  /** Wall-clock start, fixed once known so every record of this test agrees. */
  startedAt?: number;
  /** Already stored (as completed or abandoned); never store twice. */
  recorded?: boolean;
}

let testId = 0;

const CUSTOM_PLACEHOLDER = 'Paste your own text in the box above and press save.';

function buildTest(settings: Settings, drill: ActiveDrill | null, usedQuotes: ReadonlyMap<string, number>, stubborn: string[] = []): Test {
  const { lang, mode } = settings;
  const wordOpts = { punctuation: settings.punctuation, numbers: settings.numbers, poolSize: settings.poolSize };
  const gen = (n: number) => mixIn(generateWords(lang, n, wordOpts), stubborn);
  const base = { noBackspace: settings.noBackspace };
  let session: TypingSession;
  let source: string | undefined;
  let quoteKey: string | undefined;
  if (drill) {
    const words = drill.items ? repeatWords(drill.items) : drillWords(lang, drill.targets, settings.drillLength);
    session = new TypingSession(words.length ? words : ['nothing', 'to', 'drill', 'yet'], base);
  } else if (mode.kind === 'time') {
    session = new TypingSession(gen(100), {
      ...base,
      timeLimitMs: mode.seconds * 1000,
      extendWords: () => gen(60),
    });
  } else if (mode.kind === 'words') {
    // Pairs take two slots: keep the word count as chosen.
    session = new TypingSession(gen(mode.count).slice(0, mode.count), base);
  } else if (mode.kind === 'quote') {
    const q = pickQuote(lang, mode.length, usedQuotes, settings.quoteSource);
    source = q.source;
    quoteKey = keyOf(q);
    session = new TypingSession(splitText(q.text), base);
  } else {
    const words = splitText(settings.customText);
    session = new TypingSession(words.length ? words : splitText(CUSTOM_PLACEHOLDER), base);
  }
  return { session, source, quoteKey, id: ++testId, settings, drill };
}

/** Build the stored record for a test, finished or not. */
function buildRecord(test: Test, abandoned: boolean): SessionRecord {
  const { session, source, quoteKey, settings: s, drill: d } = test;
  const ks = session.ks;
  // An abandoned test ends at its last keystroke: idle time before the restart
  // is not typing time.
  const durationMs = abandoned ? (ks.length ? ks[ks.length - 1][0] : 0) : session.elapsedMs(0);
  const mode: ModeSpec = d ? { kind: 'drill', label: d.label, targets: d.targets } : s.mode;
  // Abandoned tests stop mid-word like a timed test does: the unfinished word is not "missed".
  const res = computeResult(session.words, session.typed, ks, durationMs, abandoned || mode.kind === 'time');
  test.startedAt ??= Math.round(Date.now() - (performance.now() - (session.startT ?? performance.now())));
  const startedAt = test.startedAt;
  return {
    ...res,
    startedAt,
    dateKey: dateKey(new Date(startedAt)),
    lang: s.lang,
    mode,
    punctuation: s.punctuation,
    numbers: s.numbers,
    noBackspace: s.noBackspace,
    ...(!d && (s.mode.kind === 'time' || s.mode.kind === 'words') ? { poolSize: s.poolSize } : {}),
    ...(!d && s.mode.kind === 'quote' ? { quoteSource: s.quoteSource } : {}),
    words: session.reachedWords(),
    typed: [...session.typed],
    ks,
    source,
    ...(quoteKey ? { quoteKey } : {}),
    ...(abandoned ? { abandoned: true } : {}),
  };
}

/** Started (a key was typed), not finished, not yet stored. */
function inProgress(test: Test): boolean {
  return !test.recorded && test.session.started && !test.session.finished;
}

const TIMES = [15, 30, 60, 120];
const COUNTS = [10, 25, 50, 100];
const QUOTE_LENGTHS: QuoteLength[] = ['short', 'medium', 'long', 'any'];
const QUOTE_SOURCES: [QuoteSource, string][] = [
  ['modern', 'modern'],
  ['classic', 'classic'],
  ['any', 'both'],
];

export function TestView({ settings, update, sessions, drill, setDrill, clearDrill, onSaved, usedQuotes, stubborn }: Props) {
  // Quotes used in this view but maybe not yet back from the database.
  const localUsed = useRef(new Map<string, number>());
  const usedRef = useRef(usedQuotes);
  usedRef.current = usedQuotes;
  const allUsed = useCallback(() => new Map([...usedRef.current, ...localUsed.current]), []);
  const stubbornRef = useRef(stubborn);
  stubbornRef.current = stubborn;
  const [test, setTest] = useState<Test>(() => buildTest(settings, drill, allUsed(), stubborn));
  const [result, setResult] = useState<SessionRecord | null>(null);
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const testRef = useRef(test);
  testRef.current = test;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const drillRef = useRef(drill);
  drillRef.current = drill;
  const resultRef = useRef(result);
  /** When the current results appeared (keys are ignored for a moment after that). */
  const resultAtRef = useRef(0);
  resultRef.current = result;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const focusInput = useCallback(() => inputRef.current?.focus({ preventScroll: true }), []);

  /** A test you leave after typing still counts: store it as abandoned. */
  const abandonCurrent = useCallback(() => {
    const t = testRef.current;
    if (!inProgress(t) || resultRef.current) return;
    t.recorded = true;
    if (t.quoteKey) localUsed.current.set(t.quoteKey, Date.now());
    // A timed test whose time ran out before the timer noticed is complete.
    if (t.session.tick(performance.now())) {
      const rec = buildRecord(t, false);
      if (worthSaving(rec)) onSavedRef.current(rec);
      return;
    }
    onSavedRef.current(buildRecord(t, true));
  }, []);

  const restart = useCallback(() => {
    abandonCurrent();
    setResult(null);
    setTest(buildTest(settingsRef.current, drillRef.current, allUsed(), stubbornRef.current));
    setTimeout(focusInput, 0);
  }, [focusInput, abandonCurrent, allUsed]);

  /** After a repeat round, "next" leaves it; after anything else it builds a new test of the same kind. */
  const next = useCallback(() => {
    if (drillRef.current?.items) clearDrill();
    else restart();
  }, [restart, clearDrill]);

  const repeatMistakes = useCallback(
    (items: string[]) => {
      // The same mistakes again: the drill doesn't change, so rebuild directly.
      if (JSON.stringify(drillRef.current?.items) === JSON.stringify(items)) restart();
      else setDrill({ label: REPEAT_LABEL, targets: items.map((key) => ({ kind: 'word', key })), items });
    },
    [setDrill, restart],
  );
  const nextRef = useRef(next);
  nextRef.current = next;
  const repeatRef = useRef(repeatMistakes);
  repeatRef.current = repeatMistakes;

  // Leaving the Test tab mid-test abandons it.
  useEffect(() => abandonCurrent, [abandonCurrent]);

  // Closing or reloading the page mid-test: IndexedDB can't be trusted to
  // finish during unload, so park the record synchronously in localStorage.
  useEffect(() => {
    const onHide = () => {
      const t = testRef.current;
      if (!inProgress(t) || resultRef.current) return;
      stashAbandoned(buildRecord(t, true));
    };
    const onShow = (e: PageTransitionEvent) => {
      // Restored from the back/forward cache: the test is still alive.
      const t = testRef.current;
      if (e.persisted && inProgress(t)) unstashAbandoned(buildRecord(t, true).startedAt);
    };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onShow);
    };
  }, []);

  // Rebuild when anything that changes the text changes.
  const configKey = JSON.stringify([
    settings.lang,
    settings.mode,
    settings.punctuation,
    settings.numbers,
    settings.noBackspace,
    settings.poolSize,
    settings.customText,
    settings.quoteSource,
    settings.drillLength,
    drill,
  ]);
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    restart();
  }, [configKey, restart]);

  const finish = useCallback(() => {
    const t = testRef.current;
    if (t.recorded) return;
    t.recorded = true;
    if (t.quoteKey) localUsed.current.set(t.quoteKey, Date.now());
    const rec = buildRecord(t, false);
    resultAtRef.current = performance.now();
    setResult(rec);
    if (worthSaving(rec)) onSavedRef.current(rec);
  }, []);

  const apply = useCallback(
    (a: Action, t: number) => {
      const { session } = testRef.current;
      if (resultRef.current) return;
      if (a.type === 'restart') return restart();
      if (a.type === 'char') session.typeChar(a.ch, t);
      else if (a.type === 'back') session.backspace(t);
      else if (a.type === 'wordBack') session.wordBackspace(t);
      else return;
      if (session.finished) finish();
      else force();
    },
    [finish, restart],
  );

  // Native listeners: React's onBeforeInput does not expose inputType.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const onBeforeInput = (e: InputEvent) => {
      if (e.isComposing || e.inputType === 'insertCompositionText') return;
      e.preventDefault();
      const t = e.timeStamp || performance.now();
      for (const a of textActions(e.inputType, e.data)) apply(a, t);
    };
    const onCompositionEnd = (e: CompositionEvent) => {
      const t = e.timeStamp || performance.now();
      for (const a of textActions('insertText', e.data)) apply(a, t);
      el.value = '';
    };
    const onInput = () => {
      el.value = '';
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Dead') return;
      if (shouldPreventKeydown(e)) e.preventDefault();
      const a = keydownAction(e);
      if (a.type !== 'none') apply(a, e.timeStamp || performance.now());
    };
    el.addEventListener('beforeinput', onBeforeInput);
    el.addEventListener('compositionend', onCompositionEnd);
    el.addEventListener('input', onInput);
    el.addEventListener('keydown', onKeyDown);
    return () => {
      el.removeEventListener('beforeinput', onBeforeInput);
      el.removeEventListener('compositionend', onCompositionEnd);
      el.removeEventListener('input', onInput);
      el.removeEventListener('keydown', onKeyDown);
    };
  }, [apply, result]);

  // Timer for timed tests and the live display.
  const running = test.session.started && !test.session.finished && !result;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const { session } = testRef.current;
      if (session.tick(performance.now())) finish();
      else force();
    }, 100);
    return () => clearInterval(id);
  }, [running, finish, test.id]);

  // Typing anywhere focuses the test; Tab/Enter/Esc on the results repeats the mistakes or starts the next test.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inField = target.closest('input, textarea, select, [contenteditable]') && target !== inputRef.current;
      if (inField) return;
      const res = resultRef.current;
      if (res) {
        // Right after a test, keys typed in the flow must not start the next one.
        if (performance.now() - resultAtRef.current < RESULT_LOCK_MS) {
          if (e.key === 'Tab' || e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') e.preventDefault();
          return;
        }
        // Mistakes have to be repeated once: the keys only start the repeat
        // round; moving on without it takes a click on "skip". What is still
        // wrong after that round comes back in later tests instead.
        if (e.key === 'Tab' || e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          const items = drillRef.current?.items ? [] : mistakeItems(res.words, res.typed, res.ks);
          if (items.length) repeatRef.current(items);
          else nextRef.current();
        }
        return;
      }
      if (target === inputRef.current) return;
      if (e.key === 'Tab' || e.key === 'Escape') {
        e.preventDefault();
        restart();
      } else if (e.key.length === 1 && !e.metaKey && !(e.ctrlKey && !e.altKey)) {
        focusInput();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [restart, focusInput]);

  useEffect(() => {
    focusInput();
  }, [focusInput]);

  const { session } = test;
  const elapsed = session.started ? session.elapsedMs(performance.now()) : 0;
  const mode = settings.mode;

  if (result) {
    return (
      <ResultsView
        result={result}
        sessions={sessions}
        onNext={next}
        onRepeat={repeatMistakes}
        drill={drill}
        onExitDrill={() => {
          clearDrill();
        }}
      />
    );
  }

  const liveWpm =
    elapsed > 1000 ? Math.round((wpmChars(session.words, session.typed, true, missedSpaceWords(session.ks, session.typed)) / 5) * (60000 / elapsed)) : 0;
  // Timed tests show no countdown (watching the clock distracts); others show words done.
  const progress = mode.kind === 'time' && !drill ? null : `${session.wordIndex}/${session.words.length}`;

  return (
    <div>
      {drill ? (
        <div className="config">
          <span className="drill-banner" style={{ margin: 0 }}>
            Drill: <b>{drill.label}</b>
          </span>
          {!drill.items && (
            <>
              <span className="sep" />
              <div className="group">
                {[25, 50, 100].map((n) => (
                  <button key={n} className={`opt ${settings.drillLength === n ? 'on' : ''}`} onClick={() => update({ drillLength: n })}>
                    {n}
                  </button>
                ))}
              </div>
            </>
          )}
          <span className="sep" />
          <Toggle label="no backspace" on={settings.noBackspace} onClick={() => update({ noBackspace: !settings.noBackspace })} />
          <span className="sep" />
          <button className="opt" onClick={clearDrill}>
            ✕ exit drill
          </button>
        </div>
      ) : (
        <ConfigBar settings={settings} update={update} />
      )}

      {!drill && mode.kind === 'custom' && !session.started && <CustomEditor settings={settings} update={update} />}

      <div className="typing-wrap">
        <div className="live" aria-live="off">
          {session.started ? (
            <>
              {progress && <span>{progress}</span>}
              {settings.liveWpm && <span className="dim">{liveWpm} wpm</span>}
            </>
          ) : (
            <span className="dim" style={{ fontSize: '0.9rem', fontFamily: 'var(--font-sans)' }}>
              {settings.lang === 'de' ? 'Deutsch' : 'English'} · {drill ? 'drill' : modeText(mode)}
              {!drill && mode.kind === 'quote' && ` · ${freshText(quotePoolInfo(settings.lang, mode.length, allUsed(), settings.quoteSource))}`}
              {!drill && (mode.kind === 'time' || mode.kind === 'words') && stubborn.length > 0 && (
                <span title={stubborn.join(' · ')}>{` · ${stubborn.length} stubborn word${stubborn.length > 1 ? 's' : ''} mixed in`}</span>
              )}
              {settings.noBackspace ? ' · no backspace' : ''}
            </span>
          )}
        </div>
        <Words session={session} focused={focused} onClick={focusInput} />
        <textarea
          ref={inputRef}
          className="hidden-input"
          aria-label="Typing input"
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
      </div>
      <button className="restart" onClick={restart} aria-label="Restart test" title="Restart (Tab)">
        ↻ restart
      </button>
      <div className="hints">
        <kbd>tab</kbd> or <kbd>esc</kbd> restart · <kbd>ctrl</kbd>+<kbd>backspace</kbd> delete word
      </div>
    </div>
  );
}

function freshText({ total, fresh }: { total: number; fresh: number }): string {
  return fresh > 0 ? `${fresh} of ${total} not typed yet` : `all ${total} typed, repeating the oldest`;
}

function modeText(m: ModeSpec): string {
  if (m.kind === 'time') return `${m.seconds} s`;
  if (m.kind === 'words') return `${m.count} words`;
  if (m.kind === 'quote') return `${m.length} quote`;
  return 'custom text';
}

function Toggle({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button className={`opt ${on ? 'on' : ''}`} onClick={onClick} aria-pressed={on}>
      {label}
    </button>
  );
}

function ConfigBar({ settings, update }: { settings: Settings; update: (p: Partial<Settings>) => void }) {
  const m = settings.mode;
  const wordsLike = m.kind === 'time' || m.kind === 'words';
  return (
    <div className="config">
      {wordsLike && (
        <>
          <div className="group">
            <Toggle label="punctuation" on={settings.punctuation} onClick={() => update({ punctuation: !settings.punctuation })} />
            <Toggle label="numbers" on={settings.numbers} onClick={() => update({ numbers: !settings.numbers })} />
          </div>
          <span className="sep" />
          <div className="group" title="Draw words from the most frequent 200, 1000 or 5000">
            {POOL_SIZES.map((n) => (
              <Toggle key={n} label={n >= 1000 ? `${n / 1000}k` : String(n)} on={settings.poolSize === n} onClick={() => update({ poolSize: n })} />
            ))}
          </div>
          <span className="sep" />
        </>
      )}
      {m.kind === 'quote' && (
        <>
          <div className="group" title="Everyday sentences, old literature, or both">
            {QUOTE_SOURCES.map(([src, label]) => (
              <Toggle key={src} label={label} on={settings.quoteSource === src} onClick={() => update({ quoteSource: src })} />
            ))}
          </div>
          <span className="sep" />
        </>
      )}
      <div className="group">
        <Toggle label="time" on={m.kind === 'time'} onClick={() => update({ mode: { kind: 'time', seconds: 30 } })} />
        <Toggle label="words" on={m.kind === 'words'} onClick={() => update({ mode: { kind: 'words', count: 25 } })} />
        <Toggle label="quote" on={m.kind === 'quote'} onClick={() => update({ mode: { kind: 'quote', length: 'medium' } })} />
        <Toggle label="custom" on={m.kind === 'custom'} onClick={() => update({ mode: { kind: 'custom' } })} />
      </div>
      <span className="sep" />
      <div className="group">
        {m.kind === 'time' &&
          TIMES.map((s) => <Toggle key={s} label={String(s)} on={m.seconds === s} onClick={() => update({ mode: { kind: 'time', seconds: s } })} />)}
        {m.kind === 'words' &&
          COUNTS.map((c) => <Toggle key={c} label={String(c)} on={m.count === c} onClick={() => update({ mode: { kind: 'words', count: c } })} />)}
        {m.kind === 'quote' &&
          QUOTE_LENGTHS.map((l) => <Toggle key={l} label={l} on={m.length === l} onClick={() => update({ mode: { kind: 'quote', length: l } })} />)}
        {m.kind === 'custom' && <span style={{ color: 'var(--muted)', padding: '0 8px' }}>your text</span>}
      </div>
      <span className="sep" />
      <Toggle label="no backspace" on={settings.noBackspace} onClick={() => update({ noBackspace: !settings.noBackspace })} />
    </div>
  );
}

function CustomEditor({ settings, update }: { settings: Settings; update: (p: Partial<Settings>) => void }) {
  const [text, setText] = useState(settings.customText);
  return (
    <div className="custom-editor" style={{ marginBottom: 24 }}>
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste or write the text you want to practise…" aria-label="Custom text" />
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button className="btn primary" onClick={() => update({ customText: text.trim() })} disabled={text.trim() === settings.customText}>
          Save text
        </button>
        <span className="notice" style={{ margin: 0, alignSelf: 'center' }}>
          {splitText(text).length} words
        </span>
      </div>
    </div>
  );
}

function Words({ session, focused, onClick }: { session: TypingSession; focused: boolean; onClick: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  const wi = session.wordIndex;
  const typedLen = session.typed[wi]?.length ?? 0;

  useLayoutEffect(() => {
    const inner = innerRef.current;
    const caret = caretRef.current;
    const box = boxRef.current;
    if (!inner || !caret || !box) return;
    const wordEl = inner.children[wi] as HTMLElement | undefined;
    if (!wordEl) return;
    const letters = wordEl.children;
    // Letter spans share the positioned .words-inner as offsetParent with the words.
    let left: number;
    if (typedLen < letters.length) {
      left = (letters[typedLen] as HTMLElement).offsetLeft;
    } else {
      const last = letters[letters.length - 1] as HTMLElement | undefined;
      left = last ? last.offsetLeft + last.offsetWidth : wordEl.offsetLeft;
    }
    const lineH = wordEl.offsetHeight;
    caret.style.left = `${left}px`;
    caret.style.top = `${wordEl.offsetTop + (lineH - caret.offsetHeight) / 2}px`;
    // Keep the current word on the second line.
    const next = Math.max(0, wordEl.offsetTop - lineH);
    if (next !== shift) setShift(next);
  });

  // Only render a window around the current word so long timed tests stay fast.
  const words = session.words;
  return (
    <div ref={boxRef} className={`words-box ${focused ? '' : 'blurred'}`} onClick={onClick} data-testid="words">
      <div ref={innerRef} className="words-inner" style={{ transform: `translateY(${-shift}px)` }}>
        {words.slice(0, Math.max(wi + 80, 60)).map((w, i) => {
          const typed = i < session.typed.length ? session.typed[i] : '';
          const wrong = i < wi && typed !== w;
          return (
            <span key={i} className={`word ${wrong ? 'err' : ''}`}>
              {[...w].map((ch, j) => (
                <span key={j} className={j < typed.length ? (typed[j] === ch ? 'c' : 'i') : ''}>
                  {ch}
                </span>
              ))}
              {typed.length > w.length &&
                [...typed.slice(w.length)].map((ch, j) => (
                  <span key={'x' + j} className="x">
                    {ch}
                  </span>
                ))}
              {session.gaps.has(i) && (
                <span className="gap" title={session.gaps.get(i) ? 'typed instead of the space' : 'forgotten space'}>
                  {session.gaps.get(i) || '␣'}
                </span>
              )}
            </span>
          );
        })}
        <div ref={caretRef} className={`caret ${session.started ? 'typing' : ''}`} />
      </div>
      {!focused && <div className="focus-hint">Click here or start typing to focus</div>}
    </div>
  );
}
