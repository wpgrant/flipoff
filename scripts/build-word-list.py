#!/usr/bin/env python3
"""
Build a word list for the Word of the Day mode.

Reads a plain word list (words_dictionary.json, a JSON object whose keys are
words) and looks each word up with the Linux `dict` client. The output is a
JavaScript module in the same shape as words-light.js:

    export const WORDS = [
      { word: 'RESILIENCE', partOfSpeech: 'NOUN', definition: 'The power to recover quickly' },
      ...
    ];

WordNet is queried first because its entries have clean part-of-speech markers
and concise definitions. GCIDE (the Collaborative International Dictionary of
English) is used as a fallback for words WordNet does not cover. Words that are
missing from both are skipped.

Lookups are cached in a JSONL file, so a long run can be stopped and resumed.

Examples:
    # Try 100 random words and inspect the result without touching words.js
    ./scripts/build-word-list.py --sample 100 --seed 42 \
        --output /tmp/words-preview.js

    # Generate the full list (skips words with no definition)
    ./scripts/build-word-list.py

    # Restrict to display-friendly lengths
    ./scripts/build-word-list.py --min-length 5 --max-length 12
"""

import argparse
import concurrent.futures
import json
import os
import random
import re
import subprocess
import sys
import time
from datetime import date

DEFAULT_SOURCE = "js/modes/wordoftheday/words_dictionary.json"
DEFAULT_OUTPUT = "js/modes/wordoftheday/words.js"
DEFAULT_CACHE = "scripts/.dict-cache.jsonl"

# Bump a source's version when its parsing logic changes; cached records from
# older versions are looked up again. Misses are stable across parser changes.
CACHE_VERSIONS = {"wn": 2, "gcide": 5}
MISS_CACHE_VERSION = 2

# WordNet sense markers: n = noun, v = verb, a/s = adjective, r = adverb.
WORDNET_POS = {
    "n": "NOUN",
    "v": "VERB",
    "a": "ADJECTIVE",
    "s": "ADJECTIVE",
    "r": "ADVERB",
}

# GCIDE abbreviations, longest/most specific first. The regex does not require
# a comma because GCIDE occasionally omits it (e.g. "Acrasy \...\n.").
GCIDE_POS_PATTERNS = [
    (r"adv\.\s*&\s*a\.", "ADVERB"),
    (r"a\.\s*&\s*adv\.", "ADJECTIVE"),
    (r"n\.\s*pl\.", "NOUN"),
    (r"v\.\s*t\.", "VERB"),
    (r"v\.\s*i\.", "VERB"),
    (r"p\.\s*a\.", "ADJECTIVE"),
    (r"p\.\s*p\.", "VERB"),
    (r"n\.", "NOUN"),
    (r"v\.", "VERB"),
    (r"adj\.", "ADJECTIVE"),
    (r"a\.", "ADJECTIVE"),
    (r"adv\.", "ADVERB"),
    (r"prep\.", "PREPOSITION"),
    (r"conj\.", "CONJUNCTION"),
    (r"pron\.", "PRONOUN"),
    (r"interj\.", "INTERJECTION"),
    (r"num\.", "NUMERAL"),
]
GCIDE_POS_RE = re.compile(
    r"(?<![a-z])(" + "|".join(pattern for pattern, _ in GCIDE_POS_PATTERNS) + r")",
    re.IGNORECASE,
)

WORDNET_SENSE_RE = re.compile(r"^\s+([nvasr]) \d+: (.*)$")
WORDNET_LATER_SENSE_RE = re.compile(r"^\s+(?:[nvasr] \d+:|\d+:)")
CROSS_REF_RE = re.compile(
    r"^(?:See(?:\s+also)?|Same as|Variant of|Var(?:\.|iant)? of)\s+(.+)$",
    re.IGNORECASE
)

# Single-label glosses left over from grammatical notes or GCIDE typos. These
# are not useful definitions on their own.
BAD_SHORT_DEFINITIONS = {
    "imp", "eng", "obs", "dim", "fem", "pert", "of", "hier", "ant",
    "n. 1", "& i", "?)", "pl", "var", "goth", "fr", "os", "l",
}


def normalize(word):
    """Compare headwords without case, hyphens, spaces or apostrophes."""
    return re.sub(r"[^a-z]", "", word.lower())


def join_pieces(pieces):
    """Join wrapped dictionary lines, repairing hyphenated line breaks."""
    text = ""
    for piece in pieces:
        piece = piece.strip()
        if not piece:
            continue
        if not text:
            text = piece
        elif text.endswith("-"):
            text += piece
        else:
            text += " " + piece
    return text


def cleanup_definition(text, max_length, keep_period=False):
    """Collapse whitespace, drop dictionary markup, and trim to a sane length."""
    text = re.sub(r"\{([^{}]*)\}", r"\1", text)       # {cross-references}
    text = re.sub(r"\[[^\]]*\]", " ", text)            # [syn: ...], [Obs.], [1913]
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"^\d+\.\s*", "", text)              # numbered senses
    text = re.sub(r"^\([a-z]\)\s*", "", text)          # (a) senses
    text = re.sub(r"^\([^)]{0,40}\)\s*", "", text)     # (Zool.), (Med.), ...
    text = re.sub(r';\s*"[^"]*".*$', "", text)         # "; \"example\""
    text = re.sub(r'\s*"[^"]*"$', "", text)            # trailing "example"
    text = re.sub(r"\s*--.*$", "", text)               # --Author attributions
    text = text.strip(" ;,.")

    if not text:
        return ""

    text = text[0].upper() + text[1:]

    if len(text) > max_length:
        cut = text[:max_length]
        cut = cut.rsplit(" ", 1)[0] if " " in cut else cut
        text = cut.rstrip(" ,;:.") + "..."

    if keep_period and not text.endswith(("...", ".")):
        text += "."

    return text


SENTENCE_ABBREVIATIONS = {
    "var", "cf", "esp", "e.g", "i.e", "etc", "vs", "no", "pl", "sing",
    "adj", "adv", "n", "v", "p", "pp", "st", "dr", "mr", "mrs", "fem",
}


def first_sentence(text):
    """GCIDE often appends quotations after the definition; keep the first
    sentence, but don't stop on abbreviations like "Var." or "Cf."."""
    text = text.strip()
    if not text:
        return ""

    for match in re.finditer(r"(?<=[.!?])\s+", text):
        word = re.split(r"\s+", text[:match.start()])[-1]
        if word.lower().rstrip(".") in SENTENCE_ABBREVIATIONS:
            continue
        return text[:match.start()]

    return text


def strip_leading_brackets(text):
    """Skip a leading GCIDE etymology block.

    Etymology is wrapped in square brackets but may itself contain brackets,
    e.g. "[F. d['e]falquer. See {Defalcate}.]", so a plain regex is not enough.
    """
    text = text.lstrip()
    while text.startswith("["):
        depth = 0
        closed_at = None
        for index, char in enumerate(text):
            if char == "[":
                depth += 1
            elif char == "]":
                depth -= 1
                if depth == 0:
                    closed_at = index
                    break
        if closed_at is None:
            break
        text = text[closed_at + 1:].lstrip()
    return text


def parse_wordnet(output, query, max_length):
    """Parse the first sense of the first WordNet entry in dict output."""
    if "No definitions found" in output:
        return None

    marker = re.search(r"\nFrom .*?\[wn\]:\n", output)
    if not marker:
        return None
    body = output[marker.end():]
    body = body.split("\nFrom ")[0]
    lines = body.splitlines()

    sense_index = None
    for i, line in enumerate(lines):
        if WORDNET_SENSE_RE.match(line):
            sense_index = i
            break
    if sense_index is None:
        return None

    headword = " ".join(line.strip() for line in lines[:sense_index] if line.strip())
    headword = re.sub(r"\s*\([^)]*\)\s*$", "", headword)
    if normalize(headword) != normalize(query):
        return None

    match = WORDNET_SENSE_RE.match(lines[sense_index])
    pos = WORDNET_POS.get(match.group(1), "")
    pieces = [match.group(2)]

    for line in lines[sense_index + 1:]:
        if not line.strip():
            break
        if WORDNET_LATER_SENSE_RE.match(line):
            break
        if not line.startswith(" "):
            break
        pieces.append(line.strip())

    definition = cleanup_definition(join_pieces(pieces), max_length)
    if not definition:
        return None

    return {"partOfSpeech": pos, "definition": definition, "source": "wn"}


def find_gcide_definition(body):
    """Return the offset where a GCIDE definition starts, or -1.

    Headwords, alternate spellings, pronunciations, plural forms, part of
    speech and etymology can all wrap across lines. A definition starts on a
    five-space-indented line that is not one of those preamble fragments.
    """
    depth = 0
    offset = 0

    for line in body.splitlines(keepends=True):
        stripped = line.strip()
        is_pos_fragment = bool(stripped) and GCIDE_POS_RE.fullmatch(stripped)

        if not is_pos_fragment and depth == 0 and line.startswith("     "):
            first = line.lstrip()[:1]
            if first not in ("{", "\\", "[", "&", "?"):
                # A wrapped headword can put its POS and the start of the
                # etymology on this line, as in "([...]), n. [LL. ...]" or
                # "v.\n t. [L. ...]". Those are not definitions.
                stripped_line = line.strip()
                if (not GCIDE_POS_RE.search(line)
                        and not re.match(r"^[ti]\.", stripped_line)):
                    return offset

        for char in line:
            if char == "[":
                depth += 1
            elif char == "]" and depth:
                depth -= 1

        offset += len(line)

    return -1


def gcide_pos_label(matched):
    key = re.sub(r"\s+", " ", matched.lower())
    for pattern, label in GCIDE_POS_PATTERNS:
        if re.fullmatch(pattern, key):
            return label
    return ""


def parse_gcide(output, query, max_length):
    """Parse the first section of a GCIDE entry."""
    if "No definitions found" in output:
        return None

    marker = re.search(r"\nFrom .*?\[gcide\]:\n", output)
    if not marker:
        return None
    body = output[marker.end():]
    body = body.split("\nFrom ")[0]
    body = body.strip("\n")
    if not body:
        return None

    # Locate the definition first, then read the headword block before it.
    # This keeps wrapped headwords and multi-line etymology out of the result.
    def_index = find_gcide_definition(body)
    if def_index < 0:
        return None

    head_part = body[:def_index]
    rest = body[def_index:]

    pos_match = GCIDE_POS_RE.search(head_part)
    pos = gcide_pos_label(pos_match.group(1)) if pos_match else ""

    headword = head_part.strip().splitlines()[0] if head_part.strip() else ""
    headword = re.split(r"[\\,(\[]", headword, maxsplit=1)[0].strip()
    if normalize(headword) != normalize(query):
        return None

    # Safety net for the fallback path, then strip citation brackets, numbered
    # senses, domain markers, and trailing quotations.
    rest = strip_leading_brackets(rest)
    rest = re.sub(r"\[[^\]]*\]", " ", rest)
    rest = re.sub(r"\s+", " ", rest).strip()
    rest = re.sub(r"^\d+\.\s*", "", rest)              # numbered senses
    rest = re.sub(r"^\([a-z]\)\s*", "", rest)          # (a) senses
    rest = re.sub(r"^\([^)]{0,40}\)\s*", "", rest)     # (Anc. Poet.), (Zool.)
    rest = first_sentence(rest)
    definition = cleanup_definition(rest, max_length)
    if not definition:
        return None
    if definition.lower() in BAD_SHORT_DEFINITIONS:
        return None
    if len(definition) <= 1 or "\\" in definition or "|" in definition:
        return None

    return {"partOfSpeech": pos, "definition": definition, "source": "gcide"}


def resolve_gcide_reference(entry, query, timeout, max_length, host, retries, depth):
    """Turn "See Abnet" / "Same as Acanthus" into the referenced definition."""
    match = CROSS_REF_RE.match(entry["definition"])
    if not match:
        return None

    raw = match.group(1).split(",")[0]
    target = re.sub(r"[^A-Za-z -]", " ", raw)
    target = re.sub(r"\s+", " ", target).strip()
    if not target or normalize(target) == normalize(query):
        return None

    resolved = lookup(target, ["gcide"], timeout, max_length, host, retries,
                      depth - 1)
    if isinstance(resolved, dict) and "error" not in resolved:
        return resolved
    return None


def lookup(word, databases, timeout, max_length, host=None, retries=2,
           depth=2):
    """Try each database in order. Returns an entry dict, None on a miss, or
    {"error": ...} when the lookup itself failed (and should not be cached)."""
    for database in databases:
        miss = False
        last_error = None

        for attempt in range(retries + 1):
            command = ["dict", "-C", "-d", database]
            if host:
                command += ["-h", host]
            command.append(word)

            try:
                result = subprocess.run(
                    command,
                    capture_output=True,
                    text=True,
                    timeout=timeout,
                )
            except subprocess.TimeoutExpired:
                last_error = f"{database} timed out"
                time.sleep(min(5, 2 ** attempt))
                continue
            except FileNotFoundError:
                raise SystemExit("dict is not installed or not on PATH")

            output = result.stdout or ""

            # dict exits 20 when the word is not in the selected database.
            if result.returncode == 20 or "No definitions found" in output:
                miss = True
                break

            if result.returncode != 0:
                last_error = f"{database} exited {result.returncode}"
                time.sleep(min(5, 2 ** attempt))
                continue

            if "From " not in output:
                last_error = f"{database} returned no entry"
                time.sleep(min(5, 2 ** attempt))
                continue

            if database == "wn":
                entry = parse_wordnet(output, word, max_length)
            elif database == "gcide":
                entry = parse_gcide(output, word, max_length)
            else:
                raise SystemExit(f"Unsupported database: {database}")

            if entry:
                if database == "gcide":
                    if CROSS_REF_RE.match(entry["definition"]):
                        resolved = (resolve_gcide_reference(
                            entry, word, timeout, max_length, host, retries,
                            depth) if depth > 0 else None)
                        if not resolved:
                            miss = True
                            break
                        entry = {
                            "partOfSpeech": (entry["partOfSpeech"]
                                             or resolved["partOfSpeech"]),
                            "definition": resolved["definition"],
                            "source": "gcide",
                        }
                return entry

            # A well-formed entry that we rejected (e.g. headword mismatch) is
            # deterministic, so treat it as a miss and try the next database.
            miss = True
            break

        if not miss and last_error:
            return {"error": last_error}

    return None


def load_words(path, min_length, max_length, sample, seed):
    with open(path, encoding="utf-8") as handle:
        raw = json.load(handle)

    words = [word.lower() for word in raw.keys() if word.isalpha()]
    words = [word for word in words if len(word) >= min_length]
    if max_length:
        words = [word for word in words if len(word) <= max_length]

    if sample:
        rng = random.Random(seed)
        words = rng.sample(words, min(sample, len(words)))

    return words


def load_cache(path):
    cache = {}
    if not os.path.exists(path):
        return cache
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                continue
            if record.get("miss"):
                if record.get("v", 0) < MISS_CACHE_VERSION:
                    continue
            else:
                source = record.get("src", "")
                if record.get("v", 0) < CACHE_VERSIONS.get(source, 999):
                    continue
                if record.get("d", "").lower() in BAD_SHORT_DEFINITIONS:
                    continue
            cache[record["w"]] = record
    return cache


def cache_record(word, entry):
    if entry is None:
        return {"v": MISS_CACHE_VERSION, "w": word, "miss": 1}
    return {
        "v": CACHE_VERSIONS.get(entry["source"], 999),
        "w": word,
        "pos": entry["partOfSpeech"],
        "d": entry["definition"],
        "src": entry["source"],
    }


def write_js(path, entries, stats, source_name):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(f"// Generated by scripts/build-word-list.py from {source_name}.\n")
        handle.write(f"// Generated on {date.today().isoformat()} — {len(entries)} entries with definitions.\n")
        handle.write(f"// Sources: WordNet {stats['wn']}, GCIDE {stats['gcide']}; "
                     f"{stats['misses']} words had no definition and were skipped.\n")
        handle.write("export const WORDS = [\n")
        for entry in entries:
            word = json.dumps(entry["word"].upper(), ensure_ascii=False)
            pos = json.dumps(entry["partOfSpeech"], ensure_ascii=False)
            definition = json.dumps(entry["definition"], ensure_ascii=False)
            handle.write(f"  {{ word: {word}, partOfSpeech: {pos}, definition: {definition} }},\n")
        handle.write("];\n")


def main():
    parser = argparse.ArgumentParser(
        description="Generate a Word of the Day list using the dict client.",
    )
    parser.add_argument("--source", default=DEFAULT_SOURCE,
                        help=f"words_dictionary.json path (default: {DEFAULT_SOURCE})")
    parser.add_argument("--output", default=DEFAULT_OUTPUT,
                        help=f"output JS module (default: {DEFAULT_OUTPUT})")
    parser.add_argument("--cache", default=DEFAULT_CACHE,
                        help=f"lookup cache (default: {DEFAULT_CACHE})")
    parser.add_argument("--limit", type=int, default=0,
                        help="only process the first N words (0 = all)")
    parser.add_argument("--sample", type=int, default=0,
                        help="randomly sample N words instead (0 = off)")
    parser.add_argument("--seed", type=int, default=42,
                        help="random seed for --sample (default: 42)")
    parser.add_argument("--min-length", type=int, default=4,
                        help="skip words shorter than this (default: 4)")
    parser.add_argument("--max-length", type=int, default=0,
                        help="skip words longer than this (0 = no limit)")
    parser.add_argument("--max-definition-length", type=int, default=120,
                        help="trim definitions to this many characters (default: 120)")
    parser.add_argument("--databases", default="wn,gcide",
                        help="comma-separated dict databases in priority order")
    parser.add_argument("--jobs", type=int, default=8,
                        help="parallel lookups (default: 8)")
    parser.add_argument("--timeout", type=float, default=20,
                        help="per-lookup timeout in seconds (default: 20)")
    parser.add_argument("--retries", type=int, default=2,
                        help="retries for failed lookups (default: 2)")
    parser.add_argument("--host", default=None,
                        help="optional dict server host passed to dict -h")
    parser.add_argument("--no-cache", action="store_true",
                        help="ignore existing cache and do not write new entries")
    parser.add_argument("--show-misses", type=int, default=10,
                        help="print this many missing words (default: 10)")
    args = parser.parse_args()

    databases = [db.strip() for db in args.databases.split(",") if db.strip()]
    for db in databases:
        if db not in ("wn", "gcide"):
            raise SystemExit(f"Unsupported database: {db}")

    words = load_words(args.source, args.min_length, args.max_length,
                       args.sample, args.seed)
    if args.limit:
        words = words[:args.limit]
    if not words:
        raise SystemExit("No words to process.")

    cache = {} if args.no_cache else load_cache(args.cache)
    if not args.no_cache:
        os.makedirs(os.path.dirname(args.cache) or ".", exist_ok=True)
        cache_handle = open(args.cache, "a", encoding="utf-8")
    else:
        cache_handle = None

    results = {}
    misses = []
    errors = []
    stats = {"wn": 0, "gcide": 0, "misses": 0}
    cached_hits = 0
    started = time.time()

    def record(word, entry):
        results[word] = entry
        if entry is None:
            misses.append(word)
            stats["misses"] += 1
        else:
            stats[entry["source"]] += 1
        if cache_handle:
            cache_handle.write(json.dumps(cache_record(word, entry),
                                          ensure_ascii=False) + "\n")
            cache_handle.flush()

    pending = []
    for word in words:
        record_cached = cache.get(word)
        if record_cached is not None:
            if "miss" in record_cached:
                results[word] = None
                misses.append(word)
                stats["misses"] += 1
            else:
                results[word] = {
                    "partOfSpeech": record_cached.get("pos", ""),
                    "definition": record_cached.get("d", ""),
                    "source": record_cached.get("src", ""),
                }
                stats[record_cached.get("src", "wn")] += 1
                cached_hits += 1
        else:
            pending.append(word)

    print(f"Words: {len(words)} ({len(pending)} to look up, "
          f"{cached_hits} from cache)", file=sys.stderr)

    done = len(words) - len(pending)
    last_report = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.jobs) as pool:
        futures = {
            pool.submit(lookup, word, databases, args.timeout,
                        args.max_definition_length, args.host,
                        args.retries): word
            for word in pending
        }
        for future in concurrent.futures.as_completed(futures):
            word = futures[future]
            try:
                entry = future.result()
            except Exception as exc:  # noqa: BLE001 - report and keep going
                entry = {"error": str(exc)}
            if isinstance(entry, dict) and "error" in entry:
                errors.append((word, entry["error"]))
                results[word] = None
            else:
                record(word, entry)
            done += 1
            if time.time() - last_report >= 30 or done == len(words):
                last_report = time.time()
                rate = (done - (len(words) - len(pending))) / max(
                    0.001, time.time() - started)
                print(f"  {done}/{len(words)}  {rate:.1f} words/s  "
                      f"hits: {len(results) - len(misses) - len(errors)}  "
                      f"errors: {len(errors)}", file=sys.stderr)

    if cache_handle:
        cache_handle.close()

    ordered = [
        {"word": word, **results[word]}
        for word in words
        if results.get(word)
    ]
    write_js(args.output, ordered, stats, os.path.basename(args.source))

    total = len(words)
    found = len(ordered)
    print()
    print(f"Scanned:            {total}")
    print(f"With definitions:   {found} ({found / total * 100:.1f}%)")
    print(f"  WordNet:          {stats['wn']}")
    print(f"  GCIDE:            {stats['gcide']}")
    print(f"No definition:      {stats['misses']}")
    if errors:
        print(f"Errors:             {len(errors)}")
    if ordered:
        average = sum(len(entry["definition"]) for entry in ordered) / found
        print(f"Avg definition:     {average:.0f} chars")
    print(f"Wrote:              {args.output}")

    if args.show_misses and misses:
        shown = ", ".join(misses[:args.show_misses])
        print(f"Missing (first {min(args.show_misses, len(misses))}): {shown}")


if __name__ == "__main__":
    main()
