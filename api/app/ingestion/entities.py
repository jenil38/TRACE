"""Entity extraction.

Rule-based rather than model-based: the entity types that decide a claim
(policy IDs, claim refs, invoice numbers, amounts, dates, registrations) are
*structured* and regex recall on them is near-perfect, while a general NER model
would add a large dependency and still miss domain identifiers. Person and
organisation detection is heuristic and reports lower confidence accordingly.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime

MONTHS = {
    "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3,
    "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6, "jul": 7, "july": 7,
    "aug": 8, "august": 8, "sep": 9, "sept": 9, "september": 9, "oct": 10,
    "october": 10, "nov": 11, "november": 11, "dec": 12, "december": 12,
}

ORG_SUFFIX = r"(?:Ltd|Limited|LLP|PLC|plc|Inc|Incorporated|GmbH|BV|NV|SA|AG|LLC|Co|Company|Group|Holdings|Services|Solutions|Autoworks|Motors|Garage|Insurance|Assurance|Bank|Hospital|Clinic|Constabulary|Police)"

TITLE = r"(?:Mr|Mrs|Ms|Miss|Dr|Prof|Sgt|PC|DC|DI|Insp|Officer|Cllr)"

PATTERNS: dict[str, re.Pattern] = {
    "POLICY_NUMBER": re.compile(
        # The context-free "XX-99999" form must exclude prefixes owned by other
        # identifier types. Without the exclusion an invoice reference is
        # reclassified as a policy number, which then manufactures a phantom
        # "policy number disagrees across documents" contradiction.
        r"\b(?:policy(?:\s+(?:no|number|ref))?\.?\s*[:#]?\s*)([A-Z]{1,4}[-/]?\d{4,12}[A-Z0-9\-/]*)\b"
        r"|\b(?!INV|CLM|CLA|RTC|VH|PO|REF|ISO|VAT)([A-Z]{2,4}-\d{5,9})\b",
        re.IGNORECASE,
    ),
    "CLAIM_ID": re.compile(
        r"\b(?:claim(?:\s+(?:no|number|ref|id))?\.?\s*[:#]?\s*)?((?:CLM|CLA|CLM-|C)[-/]?\d{2,4}[-/]?\d{3,8})\b",
        re.IGNORECASE,
    ),
    "INVOICE_NUMBER": re.compile(
        # Two guards, each fixing a real false positive seen in the seed corpus:
        #   closing \b on the keyword — "involved" was matching as inv + "olved"
        #   lookahead for a digit    — "Invoice date" was capturing "date"
        r"\b(?:invoice|inv|bill)\b(?:\s+(?:no|number|ref))?\.?\s*[:#]?\s*"
        r"((?=[A-Za-z0-9\-/]*\d)[A-Z0-9][A-Z0-9\-/]{3,20})\b",
        re.IGNORECASE,
    ),
    "MONEY": re.compile(
        r"(?:[£$€]\s?\d{1,3}(?:,\d{3})*(?:\.\d{2})?)"
        r"|(?:\b\d{1,3}(?:,\d{3})*(?:\.\d{2})?\s?(?:GBP|USD|EUR|CHF|CAD|AUD)\b)"
        # Currency code first ("GBP 18,400.00") is just as common as the symbol
        # form in exported, generated and non-UK documents.
        r"|(?:\b(?:GBP|USD|EUR|CHF|CAD|AUD)\s?\d{1,3}(?:,\d{3})*(?:\.\d{2})?\b)"
    ),
    "EMAIL": re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]{2,}\b"),
    "PHONE": re.compile(r"(?:\+\d{1,3}[\s-]?)?(?:\(?0\d{2,4}\)?[\s-]?)?\d{3,4}[\s-]?\d{3,4}\b"),
    "VEHICLE": re.compile(
        r"\b([A-Z]{2}\d{2}\s?[A-Z]{3})\b"                 # UK plate, e.g. LX19 KTR
        r"|\b([A-HJ-NPR-Z0-9]{17})\b"                      # VIN
    ),
    "MEASURE": re.compile(
        r"\b(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s?(miles|mi|km|kilometres|kg|litres|l|hours|hrs)\b",
        re.IGNORECASE,
    ),
}

DATE_PATTERNS = [
    re.compile(r"\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b"),
    re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b"),
    re.compile(
        r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(" + "|".join(MONTHS) + r")\.?\s+(\d{4})\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(" + "|".join(MONTHS) + r")\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b",
        re.IGNORECASE,
    ),
]

PERSON_RE = re.compile(
    rf"\b(?:{TITLE}\.?\s+)?([A-Z][a-z]{{1,15}}(?:\s+[A-Z]\.?)?\s+[A-Z][a-z]{{2,20}})\b"
)
ORG_RE = re.compile(rf"\b((?:[A-Z][\w&'\-]+\s+){{0,4}}{ORG_SUFFIX})\b")
LOCATION_RE = re.compile(
    r"\b((?:[A-Z]\d{1,2}\d{0,2}|[A-Z]{1,2}\d{1,2}[A-Z]?)\s?\d[A-Z]{2})\b"      # UK postcode
    r"|\b(?:near|at|on|in)\s+(?:the\s+)?((?:[A-Z]\d{2,4}\b|[A-Z][a-z]{3,20}(?:\s+[A-Z][a-z]{3,20}){0,2}))\b"
)

#: Trailing words that make a capitalised pair a place or a business rather
#: than a person. Address lines are by far the largest source of phantom people,
#: and a phantom person becomes a phantom identity contradiction.
NON_PERSON_TAIL = {
    "industrial", "estate", "road", "street", "avenue", "lane", "court",
    "house", "works", "centre", "center", "close", "drive", "way", "place",
    "square", "gardens", "terrace", "hill", "green", "bridge", "park",
    "constabulary", "police", "assurance", "insurance", "services", "limited",
    "ltd", "group", "holdings", "autoworks", "motors", "garage", "bakehouse",
    "logistics", "solutions", "systems", "partners", "associates",
}

STOP_NAMES = {
    "The Following", "This Document", "Dear Sir", "Yours Sincerely", "Kind Regards",
    "Please Note", "Total Amount", "Policy Number", "Claim Number", "Invoice Number",
    "Date Of", "Page Of", "Terms And", "In Respect", "Road Traffic", "Motor Vehicle",
}

CONFIDENCE = {
    "POLICY_NUMBER": 0.93, "CLAIM_ID": 0.92, "INVOICE_NUMBER": 0.90,
    "MONEY": 0.95, "DATE": 0.90, "EMAIL": 0.97, "PHONE": 0.72,
    "VEHICLE": 0.88, "MEASURE": 0.86, "PERSON": 0.62, "ORG": 0.70, "LOCATION": 0.58,
}


@dataclass
class EntityHit:
    entity_type: str
    value: str
    normalised: str
    surface_form: str
    span_start: int
    span_end: int
    confidence: float
    page_number: int | None = None
    context: str = ""
    attributes: dict = field(default_factory=dict)


def normalise(entity_type: str, value: str) -> str:
    v = value.strip()
    if entity_type in {"POLICY_NUMBER", "CLAIM_ID", "INVOICE_NUMBER", "VEHICLE"}:
        return re.sub(r"[\s\-/]", "", v).upper()
    if entity_type == "MONEY":
        digits = re.sub(r"[^\d.]", "", v)
        try:
            return f"{float(digits):.2f}"
        except ValueError:
            return v.upper()
    if entity_type == "MEASURE":
        m = re.match(r"([\d,\.]+)\s?(\w+)", v)
        if m:
            num = m.group(1).replace(",", "")
            unit = m.group(2).lower()
            unit = {"mi": "miles", "l": "litres", "hrs": "hours"}.get(unit, unit)
            try:
                return f"{float(num):g} {unit}"
            except ValueError:
                return v.lower()
    if entity_type == "DATE":
        return v
    if entity_type == "EMAIL":
        return v.lower()
    if entity_type == "PHONE":
        return re.sub(r"[^\d+]", "", v)
    # PERSON / ORG / LOCATION: casefold and collapse whitespace
    return re.sub(r"\s+", " ", v).strip().lower()


def parse_date(text: str) -> date | None:
    for pattern in DATE_PATTERNS:
        m = pattern.search(text)
        if not m:
            continue
        g = m.groups()
        try:
            if pattern is DATE_PATTERNS[0]:
                d, mth, y = int(g[0]), int(g[1]), int(g[2])
                if y < 100:
                    y += 2000 if y < 70 else 1900
                if mth > 12 and d <= 12:   # US-ordered fallback
                    d, mth = mth, d
                return date(y, mth, d)
            if pattern is DATE_PATTERNS[1]:
                return date(int(g[0]), int(g[1]), int(g[2]))
            if pattern is DATE_PATTERNS[2]:
                return date(int(g[2]), MONTHS[g[1].lower().rstrip(".")], int(g[0]))
            return date(int(g[2]), MONTHS[g[0].lower().rstrip(".")], int(g[1]))
        except (ValueError, KeyError):
            continue
    return None


def _context(text: str, start: int, end: int, width: int = 90) -> str:
    return re.sub(
        r"\s+", " ", text[max(0, start - width) : min(len(text), end + width)]
    ).strip()


def extract_entities(text: str, *, page_number: int | None = None) -> list[EntityHit]:
    """All entity types over one page of text. Overlaps are resolved by keeping
    the higher-confidence, longer span."""
    hits: list[EntityHit] = []

    def add(etype: str, value: str, start: int, end: int, **attrs) -> None:
        value = value.strip(" .,;: ")
        if not value or len(value) > 200:
            return
        hits.append(
            EntityHit(
                entity_type=etype,
                value=value,
                normalised=normalise(etype, value),
                surface_form=value,
                span_start=start,
                span_end=end,
                confidence=CONFIDENCE.get(etype, 0.6),
                page_number=page_number,
                context=_context(text, start, end),
                attributes=attrs,
            )
        )

    for etype, pattern in PATTERNS.items():
        for m in pattern.finditer(text):
            if etype == "MEASURE":
                # The whole match, not group 1: the capture holds only the
                # number, and "41,200" without "miles" cannot be recognised as
                # an odometer reading downstream.
                value = m.group(0)
            else:
                value = next((g for g in m.groups() if g), m.group(0))
            add(etype, value, m.start(), m.end())

    for pattern in DATE_PATTERNS:
        for m in pattern.finditer(text):
            parsed = parse_date(m.group(0))
            if parsed and 1990 <= parsed.year <= 2100:
                add("DATE", m.group(0), m.start(), m.end(), iso=parsed.isoformat())

    for m in PERSON_RE.finditer(text):
        name = m.group(1)
        if name in STOP_NAMES or name.isupper():
            continue
        # A name spanning a line break is two unrelated capitalised words that
        # happen to sit either side of a newline, not a person.
        if "\n" in name or "\r" in name:
            continue
        words = name.split()
        if any(w.lower() in {"the", "and", "for", "with", "from"} for w in words):
            continue
        if words and words[-1].lower() in NON_PERSON_TAIL:
            continue
        add("PERSON", name, m.start(1), m.end(1))

    for m in ORG_RE.finditer(text):
        add("ORG", m.group(1), m.start(1), m.end(1))

    for m in LOCATION_RE.finditer(text):
        value = next((g for g in m.groups() if g), None)
        if value and value not in STOP_NAMES:
            add("LOCATION", value, m.start(), m.end())

    return _dedupe(hits)


def _dedupe(hits: list[EntityHit]) -> list[EntityHit]:
    """Prefer the longer span; on a tie prefer higher confidence."""
    ordered = sorted(hits, key=lambda h: (-(h.span_end - h.span_start), -h.confidence))
    kept: list[EntityHit] = []
    for hit in ordered:
        clash = any(
            hit.span_start < k.span_end
            and k.span_start < hit.span_end
            and hit.entity_type == k.entity_type
            for k in kept
        )
        if not clash:
            kept.append(hit)
    return sorted(kept, key=lambda h: h.span_start)


def summarise_types(hits: list[EntityHit]) -> dict[str, int]:
    out: dict[str, int] = {}
    for h in hits:
        out[h.entity_type] = out.get(h.entity_type, 0) + 1
    return out


def to_datetime(iso_value: str) -> datetime | None:
    try:
        return datetime.fromisoformat(iso_value)
    except (TypeError, ValueError):
        return None
