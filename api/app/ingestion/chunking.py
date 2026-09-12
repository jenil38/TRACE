"""Chunking strategies.

Naive fixed-window chunking is the single biggest cause of bad citations, so the
default is structure-aware: headings and numbered clauses are hard boundaries and
every chunk keeps its page number, section path and source bbox (docs/09 §3).
Fixed-size chunking is retained as a configurable baseline for comparison.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field

from app.core.config import settings
from app.ingestion.extract import ExtractedPage

MIN_SECTION_TOKENS = 24

CLAUSE_RE = re.compile(r"^\s*(\d+(?:\.\d+){0,3})\.?\s+(\S.{0,120})$")
HEADING_RE = re.compile(
    r"^\s*("
    r"(?:\d+(?:\.\d+)*\s+[^\n]{2,80})"
    r"|(?:[A-Z][A-Z0-9 ,'&/\-]{4,70})"
    r"|(?:(?:SECTION|CLAUSE|PART|APPENDIX|SCHEDULE|EXHIBIT)\s+[\w.\-]+[^\n]{0,60})"
    r")\s*$"
)
TABLE_ROW_RE = re.compile(r"\|.*\||\t.*\t|(?:\S+\s{2,}){3,}\S+")


def estimate_tokens(text: str) -> int:
    """~4 characters per token for English prose. Good enough for budgeting and
    avoids pulling in a tokenizer dependency for every document."""
    return max(1, len(text) // 4)


@dataclass
class ChunkDraft:
    ordinal: int
    content: str
    page_number: int | None
    section_path: str | None = None
    heading: str | None = None
    bbox: dict | None = None
    strategy: str = "structure"
    token_count: int = 0
    char_count: int = 0
    checksum: str = ""
    metadata: dict = field(default_factory=dict)

    def finalise(self) -> "ChunkDraft":
        self.content = self.content.strip()
        self.token_count = estimate_tokens(self.content)
        self.char_count = len(self.content)
        self.checksum = hashlib.sha256(
            f"{self.page_number}|{self.section_path}|{self.content}".encode()
        ).hexdigest()
        return self


def chunk_pages(
    pages: list[ExtractedPage],
    *,
    strategy: str | None = None,
    target_tokens: int | None = None,
    max_tokens: int | None = None,
    overlap_tokens: int | None = None,
) -> list[ChunkDraft]:
    strategy = (strategy or settings.chunk_strategy).lower()
    target = target_tokens or settings.chunk_target_tokens
    hard_max = max_tokens or settings.chunk_max_tokens
    overlap = overlap_tokens if overlap_tokens is not None else settings.chunk_overlap_tokens

    if strategy == "fixed":
        drafts = _fixed(pages, target, overlap)
    else:
        drafts = _structure_aware(pages, target, hard_max, overlap)

    return [d.finalise() for d in drafts if d.content.strip()]


# ------------------------------------------------------------- structure ---

def _structure_aware(
    pages: list[ExtractedPage], target: int, hard_max: int, overlap: int
) -> list[ChunkDraft]:
    drafts: list[ChunkDraft] = []
    ordinal = 0
    section_stack: list[str] = []

    for page in pages:
        if not page.text.strip():
            continue

        buffer: list[str] = []
        buffer_tokens = 0
        current_heading: str | None = None

        def flush() -> None:
            nonlocal ordinal, buffer, buffer_tokens
            body = "\n".join(buffer).strip()
            if not body:
                buffer, buffer_tokens = [], 0
                return
            drafts.append(
                ChunkDraft(
                    ordinal=ordinal,
                    content=body,
                    page_number=page.page_number,
                    section_path=" > ".join(section_stack) if section_stack else None,
                    heading=current_heading,
                    bbox=_bbox_for(page, body),
                    strategy="structure",
                    metadata={"tables": bool(TABLE_ROW_RE.search(body))},
                )
            )
            ordinal += 1
            # carry a tail forward so a fact split across a boundary stays retrievable
            if overlap > 0 and body:
                tail = body[-(overlap * 4) :]
                buffer, buffer_tokens = [tail], estimate_tokens(tail)
            else:
                buffer, buffer_tokens = [], 0

        for raw_line in page.text.split("\n"):
            line = raw_line.rstrip()
            if not line.strip():
                buffer.append("")
                continue

            clause = CLAUSE_RE.match(line)
            is_heading = bool(HEADING_RE.match(line.strip())) or bool(clause)

            # Rule 3/4: clause and heading boundaries are hard boundaries.
            # The floor is absolute, not a fraction of target: short but
            # well-structured documents (forms, schedules) must still split
            # per section, or every citation points at the whole page.
            if is_heading and buffer_tokens >= max(MIN_SECTION_TOKENS, target * 0.25):
                flush()

            if is_heading:
                label = line.strip()
                current_heading = label
                depth = label.count(".") if clause else 0
                section_stack[:] = section_stack[:depth]
                section_stack.append(label[:80])

            line_tokens = estimate_tokens(line)

            # Rule 2: never split inside a table row block.
            if TABLE_ROW_RE.search(line) and buffer_tokens + line_tokens > hard_max:
                flush()

            buffer.append(line)
            buffer_tokens += line_tokens

            if buffer_tokens >= target:
                flush()

        flush()

    return drafts


def _bbox_for(page: ExtractedPage, body: str) -> dict | None:
    """Union of the regions whose text appears in this chunk - this is what
    makes the citation highlightable in the viewer."""
    if not page.regions:
        return None
    head = body.strip().split("\n")[0][:40].lower()
    if not head:
        return None
    matches = [
        r
        for r in page.regions
        if isinstance(r.get("bbox"), dict) and head[:20] in (r.get("label") or "").lower()
    ]
    if not matches:
        return None
    xs = [r["bbox"]["x"] for r in matches]
    ys = [r["bbox"]["y"] for r in matches]
    x2 = [r["bbox"]["x"] + r["bbox"]["w"] for r in matches]
    y2 = [r["bbox"]["y"] + r["bbox"]["h"] for r in matches]
    return {
        "x": round(min(xs), 4),
        "y": round(min(ys), 4),
        "w": round(min(1.0, max(x2) - min(xs)), 4),
        "h": round(min(1.0, max(y2) - min(ys)), 4),
    }


# ----------------------------------------------------------------- fixed ---

def _fixed(pages: list[ExtractedPage], target: int, overlap: int) -> list[ChunkDraft]:
    """Fixed-size sliding window, still page-scoped so citations keep a page."""
    drafts: list[ChunkDraft] = []
    ordinal = 0
    window = target * 4
    step = max(1, window - overlap * 4)

    for page in pages:
        text = page.text.strip()
        if not text:
            continue
        start = 0
        while start < len(text):
            body = text[start : start + window]
            drafts.append(
                ChunkDraft(
                    ordinal=ordinal,
                    content=body,
                    page_number=page.page_number,
                    strategy="fixed",
                    bbox=None,
                    metadata={"window": window, "overlap": overlap * 4},
                )
            )
            ordinal += 1
            if start + window >= len(text):
                break
            start += step
    return drafts
