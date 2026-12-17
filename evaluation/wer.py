"""Word Error Rate for Greek (and other) STT evaluation.

WER = (S + D + I) / N, where N is the number of reference words, computed
from a minimum-edit-distance alignment (Levenshtein over word tokens).

Two normalisation levels are reported, so the dissertation can state exactly
what was compared (protocol doc 05: "Record tokenization and normalization"):

  strict   Unicode NFC, case-folded, punctuation removed, whitespace collapsed.
           Accents (tonos, dialytika) are KEPT: "πότε" != "ποτέ".
  relaxed  As strict, plus diacritics removed (NFD, drop combining marks).
           Measures recognition of words independent of accent placement.

Case folding maps final sigma (ς) and capital Σ to σ, so word-final sigma
differences are not counted as errors. Numbers are NOT normalised
("3" vs "τρία" counts as a substitution), so report prompts with numbers separately.

Corpus WER is total errors / total reference words (not the mean of
per-utterance WERs), the standard convention.

Usage:
    python wer.py results.csv            # columns: id,reference,hypothesis
    python wer.py results.csv --json out.json
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import unicodedata
from dataclasses import asdict, dataclass


def normalise(text: str, *, strip_diacritics: bool = False) -> str:
    text = unicodedata.normalize("NFC", text).casefold()
    # Replace every Unicode punctuation/symbol char (incl. Greek ; U+037E and · U+0387) with a space.
    text = "".join(" " if unicodedata.category(c)[0] in "PS" else c for c in text)
    if strip_diacritics:
        text = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
        text = unicodedata.normalize("NFC", text)
    return " ".join(text.split())


def tokenise(text: str, *, strip_diacritics: bool = False) -> list[str]:
    return normalise(text, strip_diacritics=strip_diacritics).split()


@dataclass(frozen=True)
class Alignment:
    substitutions: int
    deletions: int
    insertions: int
    hits: int
    reference_words: int

    @property
    def errors(self) -> int:
        return self.substitutions + self.deletions + self.insertions

    @property
    def wer(self) -> float:
        if self.reference_words == 0:
            return 0.0 if self.insertions == 0 else float("inf")
        return self.errors / self.reference_words


def align(reference: list[str], hypothesis: list[str]) -> Alignment:
    """Levenshtein alignment; on ties prefers hit/substitution, then deletion, then insertion."""
    n, m = len(reference), len(hypothesis)
    # cost[i][j] = edit distance between reference[:i] and hypothesis[:j]
    cost = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        cost[i][0] = i
    for j in range(1, m + 1):
        cost[0][j] = j
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            diag = cost[i - 1][j - 1] + (reference[i - 1] != hypothesis[j - 1])
            cost[i][j] = min(diag, cost[i - 1][j] + 1, cost[i][j - 1] + 1)

    s = d = ins = h = 0
    i, j = n, m
    while i > 0 or j > 0:
        if i > 0 and j > 0 and cost[i][j] == cost[i - 1][j - 1] + (reference[i - 1] != hypothesis[j - 1]):
            if reference[i - 1] == hypothesis[j - 1]:
                h += 1
            else:
                s += 1
            i, j = i - 1, j - 1
        elif i > 0 and cost[i][j] == cost[i - 1][j] + 1:
            d += 1
            i -= 1
        else:
            ins += 1
            j -= 1
    return Alignment(s, d, ins, h, n)


def wer(reference: str, hypothesis: str, *, strip_diacritics: bool = False) -> Alignment:
    return align(
        tokenise(reference, strip_diacritics=strip_diacritics),
        tokenise(hypothesis, strip_diacritics=strip_diacritics),
    )


def corpus(rows: list[dict[str, str]]) -> dict:
    report: dict = {"items": [], "corpus": {}}
    totals = {"strict": [0, 0, 0, 0, 0], "relaxed": [0, 0, 0, 0, 0]}
    for row in rows:
        item = {"id": row.get("id", ""), "reference": row["reference"], "hypothesis": row["hypothesis"]}
        for level, strip in (("strict", False), ("relaxed", True)):
            a = wer(row["reference"], row["hypothesis"], strip_diacritics=strip)
            item[level] = {**asdict(a), "wer": round(a.wer, 4)}
            t = totals[level]
            t[0] += a.substitutions
            t[1] += a.deletions
            t[2] += a.insertions
            t[3] += a.hits
            t[4] += a.reference_words
        report["items"].append(item)
    for level, (s, d, i, h, n) in totals.items():
        report["corpus"][level] = {
            "substitutions": s,
            "deletions": d,
            "insertions": i,
            "hits": h,
            "reference_words": n,
            "utterances": len(rows),
            "wer": round((s + d + i) / n, 4) if n else None,
        }
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("csv", help="CSV with columns id,reference,hypothesis (UTF-8)")
    parser.add_argument("--json", help="write the full report to this path")
    args = parser.parse_args(argv)

    with open(args.csv, encoding="utf-8-sig", newline="") as f:
        rows = [r for r in csv.DictReader(f) if r.get("reference", "").strip()]
    missing = [r.get("id", "?") for r in rows if r.get("hypothesis") is None]
    if missing:
        print(f"error: rows without a hypothesis column: {missing}", file=sys.stderr)
        return 2

    empty = [r.get("id", "?") for r in rows if not r["hypothesis"].strip()]
    if empty:
        print(
            f"warning: {len(empty)} row(s) have an empty hypothesis and count as all-deletions: {empty}",
            file=sys.stderr,
        )
    report = corpus(rows)
    for level in ("strict", "relaxed"):
        c = report["corpus"][level]
        print(
            f"{level:8s} WER={c['wer']}  S={c['substitutions']} D={c['deletions']} "
            f"I={c['insertions']}  N={c['reference_words']}  utterances={c['utterances']}"
        )
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
