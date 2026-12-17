"""Greek text normalisation for text-to-speech.

Piper (like most TTS voices) reads digits and abbreviations poorly: "5:30 μ.μ." came out as
"50-30 μη-μη" (TEST_RESULTS Run 7). Whisper writes numbers as digits, so text coming from
speech recognition is full of them. This module rewrites them as Greek words before
synthesis. It is deterministic and rule-based, and it does not change what the user sees.

Scope (deliberately small, each rule tested):
  cardinals up to 999,999,999,999 with grammatical gender (from nearby words),
  ordinals 1–99 (1η, 2ος…), times (5:30, "στις 5.30"), dates (17/12/2026, "1 Μαΐου"),
  euro amounts, percentages, decimals (comma; dot when not a time), thousands with dots,
  phone numbers (digit by digit, in groups), common abbreviations (π.χ., κ.λπ., π.μ.…).
Gender: feminine after «τις/στις» or before nouns such as «ώρες», «φορές», months;
masculine after «τους/στους» or before nouns such as «μήνες»; neuter otherwise.
Known limits: no case inflection of ordinals (τετάρτου), no grammatical parsing.
"""

from __future__ import annotations

import re

UNITS = [
    "μηδέν", "ένα", "δύο", "τρία", "τέσσερα", "πέντε", "έξι", "επτά", "οκτώ", "εννέα",
    "δέκα", "έντεκα", "δώδεκα", "δεκατρία", "δεκατέσσερα", "δεκαπέντε", "δεκαέξι",
    "δεκαεπτά", "δεκαοκτώ", "δεκαεννέα",
]  # fmt: skip
GENDERED = {
    1: {"m": "ένας", "f": "μία"},
    3: {"m": "τρεις", "f": "τρεις"},
    4: {"m": "τέσσερις", "f": "τέσσερις"},
    13: {"m": "δεκατρείς", "f": "δεκατρείς"},
    14: {"m": "δεκατέσσερις", "f": "δεκατέσσερις"},
}
TENS = {2: "είκοσι", 3: "τριάντα", 4: "σαράντα", 5: "πενήντα", 6: "εξήντα", 7: "εβδομήντα", 8: "ογδόντα", 9: "ενενήντα"}
HUNDREDS = {2: "διακόσι", 3: "τριακόσι", 4: "τετρακόσι", 5: "πεντακόσι", 6: "εξακόσι", 7: "επτακόσι", 8: "οκτακόσι", 9: "εννιακόσι"}
PLURAL_ENDING = {"n": "α", "m": "οι", "f": "ες"}
MONTHS_GEN = [
    "Ιανουαρίου", "Φεβρουαρίου", "Μαρτίου", "Απριλίου", "Μαΐου", "Ιουνίου",
    "Ιουλίου", "Αυγούστου", "Σεπτεμβρίου", "Οκτωβρίου", "Νοεμβρίου", "Δεκεμβρίου",
]  # fmt: skip

FEM_BEFORE = {"τις", "στις"}
MASC_BEFORE = {"τους", "στους"}
FEM_AFTER = {
    "ώρα", "ώρες", "ημέρα", "ημέρες", "μέρα", "μέρες", "εβδομάδα", "εβδομάδες", "φορά", "φορές",
    "χιλιάδες", "γυναίκες", "κυρίες", "σελίδες", "θέσεις", "ερωτήσεις", "δόσεις", "νύχτες",
    "στιγμές", "μονάδες", "ομάδες", "λίρες", "δεκαετίες",
    *(m.lower() for m in MONTHS_GEN),
}  # fmt: skip
MASC_AFTER = {
    "μήνες", "μήνας", "άνθρωποι", "ανθρώπους", "άντρες", "άνδρες", "φίλοι", "φίλους", "βαθμοί",
    "βαθμούς", "πόντοι", "πόντους", "μαθητές", "ασθενείς", "γιατροί", "γιατρούς", "τόνοι",
    "τόνους", "αιώνες", "κύριοι", "επισκέπτες", "συμμετέχοντες",
}  # fmt: skip

UPPER = "Α-ΩΆΈΉΊΌΎΏΪΫA-Z"


def _unit(n: int, g: str) -> str:
    return GENDERED.get(n, {}).get(g) or UNITS[n]


def _below_100(n: int, g: str) -> str:
    if n < 20:
        return _unit(n, g)
    t, u = divmod(n, 10)
    return TENS[t] + (f" {_unit(u, g)}" if u else "")


def _below_1000(n: int, g: str) -> str:
    h, r = divmod(n, 100)
    parts = []
    if h == 1:
        parts.append("εκατό" if r == 0 else "εκατόν")
    elif h > 1:
        parts.append(HUNDREDS[h] + PLURAL_ENDING[g])
    if r:
        parts.append(_below_100(r, g))
    return " ".join(parts)


def cardinal(n: int, gender: str = "n") -> str:
    """Greek cardinal number in words. gender: 'n' (default), 'm' or 'f'."""
    if n < 0 or n >= 10**12:
        raise ValueError(f"out of range: {n}")
    if n == 0:
        return UNITS[0]
    billions, rest = divmod(n, 10**9)
    millions, rest = divmod(rest, 10**6)
    thousands, rest = divmod(rest, 1000)
    parts = []
    if billions:
        parts.append("ένα δισεκατομμύριο" if billions == 1 else f"{_below_1000(billions, 'n')} δισεκατομμύρια")
    if millions:
        parts.append("ένα εκατομμύριο" if millions == 1 else f"{_below_1000(millions, 'n')} εκατομμύρια")
    if thousands:
        # «χιλιάδες» is feminine, so the multiplier is too: «τρεις χιλιάδες», «διακόσιες χιλιάδες».
        parts.append("χίλι" + PLURAL_ENDING[gender] if thousands == 1 else f"{_below_1000(thousands, 'f')} χιλιάδες")
    if rest:
        parts.append(_below_1000(rest, gender))
    return " ".join(parts)


ORDINAL_STEMS = {
    1: "πρώτ", 2: "δεύτερ", 3: "τρίτ", 4: "τέταρτ", 5: "πέμπτ", 6: "έκτ",
    7: "έβδομ", 8: "όγδο", 9: "ένατ", 10: "δέκατ", 11: "ενδέκατ", 12: "δωδέκατ",
}  # fmt: skip
# Tens ordinals are stressed on the ending: εικοστός, εικοστή, εικοστό.
ORDINAL_TENS = {2: "εικοστ", 3: "τριακοστ", 4: "τεσσαρακοστ", 5: "πεντηκοστ", 6: "εξηκοστ", 7: "εβδομηκοστ", 8: "ογδοηκοστ", 9: "ενενηκοστ"}
STRESSED = {"ος": "ός", "ου": "ού", "ον": "όν", "ο": "ό", "οι": "οί", "ους": "ούς", "η": "ή", "ης": "ής", "ην": "ήν", "ες": "ές", "α": "ά", "ων": "ών"}


def ordinal(n: int, suffix: str) -> str:
    """'1','η' -> 'πρώτη'; '21','η' -> 'εικοστή πρώτη'. Beyond 99, falls back to the cardinal."""
    if 1 <= n <= 12:
        return ORDINAL_STEMS[n] + suffix
    if 13 <= n <= 19:
        return f"δέκατ{suffix} {ORDINAL_STEMS[n - 10]}{suffix}"
    if 20 <= n <= 99:
        t, u = divmod(n, 10)
        head = ORDINAL_TENS[t] + STRESSED[suffix]
        return f"{head} {ordinal(u, suffix)}" if u else head
    return cardinal(n)


def _digits(s: str) -> str:
    return " ".join(UNITS[int(d)] for d in s if d.isdigit())


def _fraction(s: str) -> str:
    """Decimal part: leading zeros are read out, the rest as a number ('05' -> 'μηδέν πέντε')."""
    zeros = len(s) - len(s.lstrip("0"))
    rest = s.lstrip("0")
    return " ".join(["μηδέν"] * zeros + ([cardinal(int(rest))] if rest else []))


def _number(s: str, gender: str = "n") -> str:
    if len(s) > 12 or (len(s) > 1 and s.startswith("0")):
        return _digits(s)
    return cardinal(int(s), gender)


def _context_gender(text: str, start: int, end: int) -> str:
    before = re.search(r"(\w+)\W*$", text[:start])
    after = re.match(r"(?:\W*(?:έως|και|ή|\d+)(?!\w))*\W*(\w+)", text[end:])
    prev = before.group(1).lower() if before else ""
    nxt = after.group(1).lower() if after else ""
    if prev in FEM_BEFORE or nxt in FEM_AFTER:
        return "f"
    if prev in MASC_BEFORE or nxt in MASC_AFTER:
        return "m"
    return "n"


def _phone_groups(groups: list[str]) -> str:
    return ", ".join(_digits(g) for g in groups)


def _sub_phones(text: str) -> str:
    def plus(m: re.Match) -> str:
        return f"συν {cardinal(int(m.group(1)))}"

    text = re.sub(r"\+(\d{1,3})(?=\s?\d)", plus, text)

    def grouped(m: re.Match) -> str:
        if re.fullmatch(r"\d{1,2}-\d{1,2}-\d{4}", m.group(0)):
            return m.group(0)  # a date (17-12-2026): handled by the date rule
        groups = re.split(r"[ -]", m.group(0))
        return _phone_groups(groups) if sum(len(g) for g in groups) >= 7 else m.group(0)

    text = re.sub(r"(?<![\d.,])\d{2,5}(?:[ -]\d{2,5}){1,4}(?![\d,.]\d)(?!\d)", grouped, text)

    def dotted(m: re.Match) -> str:
        s = m.group(0)
        if re.fullmatch(r"\d{1,3}(?:\.\d{3})+", s):
            return s  # a real thousands-separated number: handled later
        return _phone_groups(s.split("."))

    text = re.sub(r"(?<![\w.,])\d+(?:\.\d+){2,}(?!\w|[.,]\d)", dotted, text)

    def continuous(m: re.Match) -> str:
        s = m.group(0)
        if len(s) == 10 and (s.startswith("2") or s.startswith("69")):
            return _phone_groups([s[:4], s[4:7], s[7:]])
        if s.startswith("00"):
            return _phone_groups([s[i : i + 3] for i in range(0, len(s), 3)])
        return s

    return re.sub(r"(?<![\d.,])\d{10,15}(?![\d])", continuous, text)


def _sub_dates(text: str) -> str:
    def date(m: re.Match) -> str:
        d, mo, y = int(m.group(1)), int(m.group(2)), m.group(3)
        if not (1 <= d <= 31 and 1 <= mo <= 12):
            return m.group(0)
        out = f"{'πρώτη' if d == 1 else cardinal(d, 'f')} {MONTHS_GEN[mo - 1]}"
        if y:
            out += " " + cardinal(int(y) + (2000 if len(y) == 2 else 0))
        return out

    text = re.sub(r"(?<![\d/])(\d{1,2})/(\d{1,2})(?:/(\d{4}|\d{2}))?(?![\d/])", date, text)
    text = re.sub(r"(?<![\d-])(\d{1,2})-(\d{1,2})-(\d{4})(?![\d-])", date, text)
    months = "|".join(MONTHS_GEN)
    return re.sub(rf"(?<![\w.,])1(?=\s+(?:{months})(?!\w))", "πρώτη", text)


def _daypart(h: int, ampm: str) -> str:
    """Everyday wording for π.μ./μ.μ. after a time: easier to say and to understand than
    «προ/μετά μεσημβρίας», which the Greek voice also mispronounces (TEST_RESULTS Run 8)."""
    h12 = h % 12 or 12
    if ampm == "π":
        return "τα μεσάνυχτα" if h12 == 12 else "τα ξημερώματα" if h12 <= 4 else "το πρωί"
    return "το μεσημέρι" if h12 == 12 or h12 <= 3 else "το απόγευμα" if h12 <= 8 else "το βράδυ"


def _clock(h: int, mm: int) -> str:
    if mm == 0:
        return cardinal(h, "f")
    if mm == 15:
        return f"{cardinal(h, 'f')} και τέταρτο"
    if mm == 30:
        return f"{cardinal(h, 'f')} και μισή"
    if mm == 45:
        nxt = (h % 12) + 1 if h <= 12 else (h + 1 if h < 24 else 1)
        return f"{cardinal(nxt, 'f')} παρά τέταρτο"
    return f"{cardinal(h, 'f')} και {cardinal(mm)}"


def _sub_times(text: str) -> str:
    def with_ampm(m: re.Match) -> str:
        h, mm, ampm = int(m.group(1)), int(m.group(2) or 0), m.group(3)
        if h > 12 or mm > 59:
            return m.group(0)
        # The abbreviation's dot may also have ended the sentence: keep a full stop then.
        ends = re.match(rf"\s*$|\s+[{UPPER}]", text[m.end() :])
        return f"{_clock(h, mm)} {_daypart(h, ampm)}" + ("." if ends else "")

    text = re.sub(r"(?<![\d.,:])(\d{1,2})(?:[:.](\d{2}))?\s*([πμ])\.μ\.", with_ampm, text)

    def time(m: re.Match) -> str:
        h, sep, mm = int(m.group(1)), m.group(2), int(m.group(3))
        if h > 24 or mm > 59:
            return m.group(0)
        if sep == ".":
            before = re.search(r"(\w+)\W*$", text[: m.start()])
            prev = before.group(1).lower() if before else ""
            after_ampm = re.match(r"\s*[πμ]\.μ\.", text[m.end() :])
            if prev not in {"στις", "τις", "ώρα", "από", "μέχρι", "έως", "ως"} and not after_ampm:
                return m.group(0)  # not a time: left for the decimal rule
        return _clock(h, mm)

    return re.sub(r"(?<![\d.,:])(\d{1,2})([:.])(\d{2})(?![\d:]|[.,]\d)", time, text)


def _sub_money_percent(text: str) -> str:
    def euros(whole: str, cents: str | None) -> str:
        out = f"{cardinal(int(whole.replace('.', '')))} ευρώ"
        if cents:
            c = int(cents.ljust(2, "0"))
            if c:
                out += " και " + ("ένα λεπτό" if c == 1 else f"{cardinal(c)} λεπτά")
        return out

    amount = r"(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?"
    text = re.sub(amount + r"\s?€", lambda m: euros(m.group(1), m.group(2)), text)
    text = re.sub(r"€\s?" + amount, lambda m: euros(m.group(1), m.group(2)), text)

    def percent(m: re.Match) -> str:
        whole, frac = m.group(1), m.group(2)
        return cardinal(int(whole)) + (f" κόμμα {_fraction(frac)}" if frac else "") + " τοις εκατό"

    return re.sub(r"(\d+)(?:,(\d+))?\s?%", percent, text)


def _sub_numbers(text: str) -> str:
    # Ranges: "1-2 ημέρες" -> "1 έως 2 ημέρες" (gender then comes from the noun after the range).
    text = re.sub(r"(?<![\w.,-])(\d+)\s?[-–]\s?(?=\d)", r"\1 έως ", text)

    def thousands(m: re.Match) -> str:
        return cardinal(int(m.group(0).replace(".", "")), _context_gender(text, m.start(), m.end()))

    text = re.sub(r"(?<![\w.,])\d{1,3}(?:\.\d{3})+(?![\d]|[.,]\d)", thousands, text)

    def decimal(m: re.Match) -> str:
        return f"{_number(m.group(1))} κόμμα {_fraction(m.group(3))}"

    text = re.sub(r"(?<![\w.,])(\d+)([,.])(\d+)(?![\w]|[.,]\d)", decimal, text)

    def ordinal_sub(m: re.Match) -> str:
        return ordinal(int(m.group(1)), m.group(2))

    text = re.sub(r"(?<![\w.,])(\d{1,3})(ους|ου|ος|ον|οι|ο|ης|ην|η|ες|α|ων)(?!\w)", ordinal_sub, text)

    def integer(m: re.Match) -> str:
        return _number(m.group(0), _context_gender(text, m.start(), m.end()))

    return re.sub(r"(?<![\w.,])\d+(?!\d)", integer, text)


# (pattern, expansion, may_end_sentence)
ABBREVIATIONS = [
    (r"Π\.\s?χ\.", "Παραδείγματος χάρη", False),
    (r"π\.\s?χ\.", "παραδείγματος χάρη", False),
    (r"κ\.\s?λπ\.", "και λοιπά", True),
    (r"κλπ\.", "και λοιπά", True),
    (r"κτλ\.", "και τα λοιπά", True),
    (r"δηλ\.", "δηλαδή", False),
    (r"τηλ\.", "τηλέφωνο", False),
    (r"π\.μ\.", "προ μεσημβρίας", True),
    (r"μ\.μ\.", "μετά μεσημβρίας", True),
    (r"π\.Χ\.", "προ Χριστού", True),
    (r"μ\.Χ\.", "μετά Χριστόν", True),
    (r"αρ\.", "αριθμός", False),
    (r"Αρ\.", "Αριθμός", False),
    (r"οδ\.", "οδός", False),
    (r"Οδ\.", "Οδός", False),
]


def _sub_abbreviations(text: str) -> str:
    for pattern, words, may_end in ABBREVIATIONS:

        def repl(m: re.Match, words=words, may_end=may_end) -> str:
            # The abbreviation's own dot may also have ended the sentence: keep a full stop then.
            ends = re.match(rf"\s*$|\s+[{UPPER}]", text_ref[0][m.end() :])
            return words + ("." if may_end and ends else "")

        text_ref = [text]
        text = re.sub(rf"(?<!\w){pattern}", repl, text)
    # Titles before a capitalised name.
    text = re.sub(rf"(?<!\w)κ\.(?=\s+[{UPPER}])", "κύριος", text)
    text = re.sub(rf"(?<!\w)κα\.?(?=\s+[{UPPER}])", "κυρία", text)
    return text


def normalize_el(text: str) -> str:
    """Rewrite digits, symbols and abbreviations in Greek text as words, for TTS."""
    if not text:
        return text
    for step in (_sub_phones, _sub_dates, _sub_times, _sub_money_percent, _sub_numbers, _sub_abbreviations):
        text = step(text)
    return text
