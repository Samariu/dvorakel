# Dvorakel

**Dvorak + Orakel**: a typing trainer that tells you what to practise.

Dvorakel runs Monkeytype-style tests in English and German. It records the timing of every keystroke and works out
which **letter pairs, letter triples, characters and words** slow you down or trip you up. Then it builds drills from
real words that contain exactly those weak spots.

It does not depend on a particular layout. The app compares the characters your OS produces, so it works with any
Dvorak variant, including custom layouts with ä/ö/ü/ß on an AltGr layer.

## Features

- **Tests**: time (15/30/60/120 s), word count (10/25/50/100), quotes (*modern*: everyday sentences; *classic*:
  public-domain literature; or both), and your own pasted text. Word tests draw from the 200, 1000 or 5000 most frequent
  words; optional punctuation and numbers.
- **Quotes don't repeat**: about 1,300 modern and 940 classic in English, 1,300 modern and 1,000 classic in German. A quote counts as used once you type its first key (finished or
  not). You get quotes you haven't typed yet first; the test screen shows how many of the chosen length are left.
  When all are used, it repeats the ones you typed longest ago.
- **Error handling**: errors shown in red, backspace allowed, Ctrl+Backspace deletes a word. If you forget a space
  (the next letter you type is the first letter of the next word), that counts as one error, a red ␣ marks the gap and
  the letter starts the next word, so the next word isn't shifted. Any other letter typed where the space belongs takes
  the space's place: it is shown in red in the gap, counts as one error, and the next word starts empty (a space typed
  right after it is ignored). Backspace at the start of a word goes back into either kind of gap. A space typed before
  the word is finished is a wrong character at that position, not a skip to the next word. There is also a
  *no-backspace* mode where mistakes can't be corrected; typing the letter the caret is on keeps you in sync. In
  no-backspace mode the test ends as soon as the last word is complete.
- **Repeat round**: after a test with mistakes, Tab/Enter/Esc start a short round with every word you got wrong twice,
  shuffled, in its exact form from the text (case and punctuation included). Moving on without it takes a click on
  *Skip*. If you typed a letter where the space belongs, the word comes back together with the next word, so the
  transition gets practised too. Corrected mistakes count as well. Only one round is forced: after it, Tab/Enter/Esc go to
  the next test (*Repeat again* is a click away). Two kinds of extra words ride along, once each:
  - **Stubborn words**: words that were still wrong the last time they came up in a repeat round return in the rounds of
    later days (spaced repetition), until you have typed them cleanly on two different days. The longest-waiting come
    first, 2 to 6 per round.
  - **Contrast pairs**: if you mixed up two letters in the test and the pair is on your Mix-ups list, two word pairs that
    differ only in those letters (for several, the most frequent in that test) (“lost last”).

  Rounds don't count for speed or accuracy, and tests contain nothing but words from the chosen pool, so the stats stay
  a fair measure.
- **Mix-ups** (Practice tab): letters you hit instead of each other on the first try, from your last 100 tests, both
  directions counted (e.g. o→a and a→o). Typing the next letter too early (“teh”) is left out; that is timing, not a
  mix-up. The mix-up drill uses word pairs that differ only in those letters (“lost / last”) and words that contain
  both. Your top mix-up is also part of the smart drill.
- **Tips after a test**: up to two short hints after a normal test, from rules of thumb, not research. Below 95 %
  accuracy the tip depends on the cause: if at least 60 % of the mistakes came on keys slower than your median, you
  hesitated, and the tip names the letters to work on; otherwise it says slow down. Others: *rushed* when a test was
  clearly faster than usual but below 97 %; speed up after ten tests around 98 % or more; letters typed in the wrong order; space errors; a mix-up from your Mix-ups list that came up twice.
- **Text size**: the typing text is 2 rem by default (about Monkeytype's size). Settings → Appearance offers 1.25 to 4.
- **EN / DE toggle** in the header. German is strict: only `ä ö ü ß` count, `ae/oe/ue/ss` are errors. German nouns
  keep their capital letters.
- **Practice tab**: your weakest letter pairs, triples, characters, words and **word transitions** (last letter →
  space → first letter of the next word). They are ranked by the time they cost you in everyday text: how often the item
  occurs (counted in the modern quotes) × how much slower than your typical item it is, with a penalty for mistakes.
  Recent sessions count more (half-life of 25 sessions); drills don't count, because repeated items look faster there
  than in normal text. You can drill any single item, the top 5 of a category, or a *smart drill* that mixes them.
  **Did the drills help?** compares each drilled item in normal tests before and after its first drill, relative to your
  average in the same period (so general progress isn't counted as a drill effect).
- **Fatigue hint**: if the last three tests of a sitting (after at least 6 minutes of practice; repeat rounds and drills
  count) are clearly worse than usual, the results screen suggests a break or stopping for the day. *Worse* means
  accuracy 1.5 points below your usual on average (with two of the three at least a point below), or speed 8 % below your
  usual for the same kind of test.
- **Stats tab**: English by default (then German, then both). A filter for the kind of test (e.g. *60 s · 200*)
  compares like with like, since a 1k test with punctuation is much slower than a 200-word one. Average speed and
  accuracy over the last 100 sessions (or 10) compared with the 100 (or 10) before, WPM and accuracy per session with your 60/100 WPM target lines,
  10- and 100-session averages, *progress
  per practice time* (speed per block of practice minutes, so gaps between days don't distort the curve), personal
  bests per mode, a practice calendar and the full session history (each session can be deleted).
- **Restarting isn't free**: a test counts as *started* at the first keystroke. If you restart it (Tab/Esc, the
  restart button, changing a setting or the language), switch tabs or close the page before it ends, it is stored
  as *abandoned*. Stats shows *completed / started* (overall and today) and lists abandoned tests in the history.
  Abandoned tests feed the weak-spot analysis, but not speed, accuracy, personal bests or the streak.
- **Streak** (can be turned off): a daily goal in minutes or tests. Every 7 goal days in a row earns a freeze (max 2),
  which is used automatically when you miss a day. Changing the goal only applies from that day on.
- **Your data stays in your browser** (IndexedDB). Nothing is sent anywhere unless you set up your own sync server (below), and every person or browser that opens
  the app has their own separate history. Data is stored per address: `localhost:5173`, `localhost:4173` and the
  GitHub Pages URL each have their own. Settings has export/import to JSON for backups or moving to another machine.
- **Sync between computers** (optional): run the small server in [`sync-server/`](sync-server/README.md) on a
  Raspberry Pi (reached over Tailscale for HTTPS) and connect each browser in Settings → Sync. Tests from all computers
  are merged, deletions and settings follow.
- **Works offline**: after you have opened the Pages site once while online, the same link also loads without a
  connection (a small service worker caches the app). Online you always get the latest version.

Keys: <kbd>Tab</kbd> / <kbd>Esc</kbd> restart, <kbd>Tab</kbd> / <kbd>Enter</kbd> on the results screen repeats your
mistakes, or starts the next test if there were none (or if this was already the repeat round).

Each test also stores its word pool (200/1k/5k) or quote source, so stats and *previous best* compare like with like.
Older tests don't have it.

## How the analysis works

For each keystroke the app stores the time, the position in the text and the typed character. From that:

- **Character latency** is the time since the previous keystroke. It is only counted when the previous key was correct
  and the gap was under 2 s, so pauses aren't counted as slowness.
- **Bigram / trigram latency** is the time from the first to the last letter of the pair/triple within a word. Only first
  attempts count; retypes after Backspace are ignored.
- **Errors** are attributed to the character that *should* have been typed (a premature space counts as a miss on the
  expected letter).
- Small samples are pulled towards your typical value so that a single slow keystroke does not top the list. Items
  need a minimum number of samples (chars 8, pairs 5, triples 4, words 2).

## Windows + AltGr note

On Windows, AltGr is sent as Ctrl+Alt. Dvorakel reads characters from the browser's `beforeinput` event, not from
keydown, so AltGr letters work no matter which modifiers are reported. Only plain Ctrl+Backspace (without Alt) counts
as "delete word".

## Development

```bash
npm install
npm run dev      # local dev server
npm test         # unit tests (Vitest)
npm run build    # production build into dist/
```

Stack: TypeScript, React, Vite, Dexie (IndexedDB), Vitest. Charts are plain SVG.

### Deployment

`.github/workflows/pages.yml` tests, builds and deploys to GitHub Pages on every push to `main`. Enable it once under
*Settings → Pages → Build and deployment → Source: GitHub Actions*.

### Content

`scripts/build_content.py` regenerates the bundled word lists and literature quotes in `src/content/`:

```bash
python -m venv .venv && .venv/bin/pip install spylls
.venv/bin/python scripts/build_content.py .content-cache
```

- **Word lists** (`src/content/*/words.json`, 10,000 words each, frequency-sorted) come from
  [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords) (OpenSubtitles 2018), licensed
  **CC BY-SA 4.0**. They are filtered with the LibreOffice Hunspell dictionaries (proper names and non-words removed,
  German noun capitalisation restored). Because the source is subtitles, the lists lean conversational.
- **Literature quotes** come from public-domain books via Project Gutenberg (15 English and 16 German books, up to 60
  quotes each): in German Fontane, Thomas Mann, Kafka, Goethe, Storm, Zweig, Schnitzler and Eichendorff (pre-1996
  spellings such as *daß* are modernised, quotes with older archaic spellings are dropped); in English Austen,
  Dickens, Brontë, Eliot, Shelley, Conan Doyle, Twain, Wilde, Alcott, Montgomery, Wharton and London. Run the script
  with `--quotes-only` to rebuild just the quotes. New books are appended to the list so earlier quotes stay the
  same (the app recognises used quotes by their text).
- **Everyday sentences** (`src/content/*/modern.json`) were written for this project.
- **Modern quotes** (`src/content/*/tatoeba.json`, 1,250 texts per language) are sentences from
  [Tatoeba](https://tatoeba.org), licensed **CC BY 2.0 FR** (some CC0). Only sentences by users who state they are native
  speakers, and only if every word is in the 10k word list (so no names, typos or rare words). Several unrelated
  sentences are joined into one text of quote length; each text names its sentence numbers and authors as source.
  `scripts/build_tatoeba.py` rebuilds them from the Tatoeba exports (see the script for the files it needs).
