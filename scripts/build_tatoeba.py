#!/usr/bin/env python3
"""Build Dvorakel's modern quotes from Tatoeba sentences (standard library only).

Usage:
    python3 scripts/build_tatoeba.py <download-dir>

<download-dir> must contain (from https://downloads.tatoeba.org/exports/):
  * per_language/eng/eng_sentences_detailed.tsv.bz2 -> eng_sentences_detailed.tsv.bz2
  * per_language/deu/deu_sentences_detailed.tsv.bz2 -> deu_sentences_detailed.tsv.bz2
  * user_languages.tar.bz2, extracted -> user_languages.csv

Tatoeba sentences are licensed CC BY 2.0 FR (a part is CC0). Every text keeps
the sentence numbers and usernames as its source, for attribution.

Filters, so the texts read like everyday language:
  * written by a user who states they are a native speaker of the language,
  * every word is in the bundled 10k frequency list (no names, typos or rare
    words; this also drops Tatoeba's countless "Tom and Mary" sentences),
  * plain letters and common punctuation only, no digits,
  * near-duplicates removed.
Sentences are then joined into texts of quote length (short/medium/long).
"""
import bz2
import json
import os
import random
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "src", "content")

LANGS = {"en": "eng", "de": "deu"}
# How many texts per length bucket and language.
TEXTS = {"short": 500, "medium": 500, "long": 250}
# Target length in characters per bucket (quoteLength(): <120 short, <220 medium).
TARGET = {"short": (60, 115), "medium": (130, 210), "long": (230, 330)}

ALLOWED = re.compile(r"^[A-Za-zÄÖÜäöüß ,.?!'\-:;\"]+$")
EN_CONTRACTIONS = set(
    """i'm i've i'll i'd you're you've you'll you'd he's he'll he'd she's she'll she'd it's it'll
    we're we've we'll we'd they're they've they'll they'd that's there's here's what's who's where's
    how's let's don't doesn't didn't can't couldn't won't wouldn't isn't aren't wasn't weren't
    haven't hasn't hadn't shouldn't mustn't""".split()
)


def natives(path, code):
    out = set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            p = line.rstrip("\n").split("\t")
            if len(p) >= 3 and p[0] == code and p[1] == "5":
                out.add(p[2])
    return out


def normalise(s):
    s = s.strip()
    s = re.sub(r"[“”„»«]", '"', s)
    s = re.sub(r"[‘’]", "'", s)
    s = re.sub(r"[–—]", "-", s)
    return re.sub(r"\s+", " ", s)


def word_ok(tok, first, lang, vocab, lower):
    core = tok.strip(",.?!:;\"")
    if core.startswith("-") or core.endswith("-") or not core:
        return False
    parts = core.split("-")
    if len(parts) > 1:
        return all(word_ok(p, first and i == 0, lang, vocab, lower) for i, p in enumerate(parts))
    if lang == "en":
        lc = core.lower()
        if lc in EN_CONTRACTIONS:
            return True
        if lc.endswith("'s"):
            lc = lc[:-2]
        if "'" in lc:
            return False
        if core == "I" or core.startswith("I'"):
            return lc in lower or core in ("I",)
        # Capitals only at the start of a sentence (names are not in the list anyway).
        return lc in lower and (core[0].islower() or first or core in vocab)
    # German: exact form (nouns keep their capital), or a lowercase word at the start.
    if core.endswith("'s"):
        core = core[:-2]
    if "'" in core:
        return False
    return core in vocab or (first and core[0].isupper() and core.lower() in lower and core.lower() in vocab)


def sentence_ok(text, lang, vocab, lower):
    if not (20 <= len(text) <= 150) or not ALLOWED.match(text):
        return False
    if not text[0].isupper() or text[-1] not in ".?!\"":
        return False
    if text.count('"') % 2:
        return False
    toks = text.split(" ")
    first = True
    for t in toks:
        if not word_ok(t, first, lang, vocab, lower):
            return False
        first = t.endswith((".", "?", "!", '."', '?"', '!"'))
    return True


def load_sentences(path, lang, native_users, vocab, lower):
    seen = set()
    out = []
    with bz2.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            p = line.rstrip("\n").split("\t")
            if len(p) < 4 or p[3] not in native_users:
                continue
            text = normalise(p[2])
            if not sentence_ok(text, lang, vocab, lower):
                continue
            key = re.sub(r"[^a-zäöüß ]", "", text.lower())
            if key in seen:
                continue
            seen.add(key)
            out.append((int(p[0]), p[3], text))
    return out


def build_texts(sentences, seed=7):
    rnd = random.Random(seed)
    pool = sorted(sentences)
    rnd.shuffle(pool)
    texts = []
    it = iter(pool)
    try:
        for bucket, n in TEXTS.items():
            lo, hi = TARGET[bucket]
            made = 0
            while made < n:
                target = rnd.randint(lo, hi)
                parts = []
                length = 0
                while length < target:
                    sid, user, text = next(it)
                    if parts and length + 1 + len(text) > hi:
                        if length >= lo:
                            break  # long enough already; the sentence is dropped
                        continue  # too long for this text; skip it (it is not reused)
                    parts.append((sid, user, text))
                    length += len(text) + (1 if len(parts) > 1 else 0)
                texts.append(
                    {
                        "text": " ".join(t for _, _, t in parts),
                        "source": "Tatoeba " + ", ".join(f"#{sid} {user}" for sid, user, _ in parts),
                    }
                )
                made += 1
    except StopIteration:
        print("  ran out of sentences", file=sys.stderr)
    return texts


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    cache = sys.argv[1]
    for lang, code in LANGS.items():
        vocab = set(json.load(open(os.path.join(OUT, lang, "words.json"), encoding="utf-8")))
        lower = {w.lower() for w in vocab}
        native_users = natives(os.path.join(cache, "user_languages.csv"), code)
        sents = load_sentences(os.path.join(cache, f"{code}_sentences_detailed.tsv.bz2"), lang, native_users, vocab, lower)
        texts = build_texts(sents)
        print(f"{lang}: {len(native_users)} native users, {len(sents)} usable sentences, {len(texts)} texts")
        with open(os.path.join(OUT, lang, "tatoeba.json"), "w", encoding="utf-8") as f:
            json.dump(texts, f, ensure_ascii=False, indent=0)
            f.write("\n")


if __name__ == "__main__":
    main()
