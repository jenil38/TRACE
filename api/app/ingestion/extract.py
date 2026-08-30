"""Text, structure and metadata extraction.

Every adapter returns the same `Extraction` shape so the pipeline downstream of
here is format-agnostic. Extraction telemetry (method, OCR usage, confidence,
text-layer coverage) is captured because it is what makes a failure diagnosable
and what caps downstream extraction confidence.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field

from app.core.config import settings
from app.ingestion import ocr
from app.ingestion.detect import MAX_PAGES

log = logging.getLogger(__name__)

HEADING_RE = re.compile(
    r"^\s*("
    r"(?:\d+(?:\.\d+)*\s+[^\n]{2,80})"          # 4.2 Exclusions
    r"|(?:[A-Z][A-Z0-9 ,'&/\-]{4,70})"          # SECTION HEADING
    r"|(?:(?:SECTION|CLAUSE|PART|APPENDIX|SCHEDULE)\s+[\w.\-]+[^\n]{0,60})"
    r")\s*$",
    re.MULTILINE,
)


class ExtractionError(Exception):
    """Carries a stable machine code so the UI can render a specific message."""

    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


@dataclass
class ExtractedPage:
    page_number: int
    text: str
    width_pt: float | None = None
    height_pt: float | None = None
    ocr_used: bool = False
    ocr_confidence: float | None = None
    text_layer_coverage: float | None = None
    has_tables: bool = False
    regions: list[dict] = field(default_factory=list)


@dataclass
class Extraction:
    pages: list[ExtractedPage]
    method: str
    metadata: dict = field(default_factory=dict)
    language: str | None = None
    requires_ocr: bool = False
    ocr_used: bool = False
    ocr_confidence: float | None = None
    text_layer_coverage: float | None = None
    has_tables: bool = False
    warnings: list[str] = field(default_factory=list)

    @property
    def text(self) -> str:
        return "\n\n".join(p.text for p in self.pages if p.text)

    @property
    def char_count(self) -> int:
        return sum(len(p.text) for p in self.pages)


def extract(data: bytes, family: str, filename: str) -> Extraction:
    if family == "pdf":
        return _extract_pdf(data)
    if family == "image":
        return _extract_image(data)
    if family == "docx":
        return _extract_docx(data)
    if family == "email":
        return _extract_email(data)
    if family == "text":
        return _extract_text(data)
    raise ExtractionError("UNSUPPORTED_TYPE", f"No extractor for '{family}' files.")


# ------------------------------------------------------------------- PDF ---

def _extract_pdf(data: bytes) -> Extraction:
    try:
        import fitz  # PyMuPDF
    except ImportError as exc:  # pragma: no cover - dependency guard
        raise ExtractionError("EXTRACTOR_MISSING", "PyMuPDF is not installed.") from exc

    try:
        doc = fitz.open(stream=data, filetype="pdf")
    except Exception as exc:
        raise ExtractionError("CORRUPT_FILE", "The PDF could not be opened.") from exc

    if doc.needs_pass:
        doc.close()
        raise ExtractionError(
            "ENCRYPTED_PDF", "This PDF is password protected and cannot be read."
        )
    if doc.page_count == 0:
        doc.close()
        raise ExtractionError("CORRUPT_FILE", "The PDF contains no pages.")
    if doc.page_count > MAX_PAGES:
        count = doc.page_count
        doc.close()
        raise ExtractionError(
            "PAGE_LIMIT", f"Document has {count} pages, above the {MAX_PAGES}-page limit."
        )

    meta = {k: v for k, v in (doc.metadata or {}).items() if v}
    pages: list[ExtractedPage] = []
    warnings: list[str] = []
    ocr_scores: list[float] = []
    coverages: list[float] = []
    any_ocr = False
    any_tables = False

    for index in range(doc.page_count):
        page = doc[index]
        rect = page.rect
        page_area = max(1.0, rect.width * rect.height)

        blocks = page.get_text("blocks") or []
        text_blocks = [b for b in blocks if len(b) > 6 and b[6] == 0]
        covered = sum(
            max(0.0, (b[2] - b[0])) * max(0.0, (b[3] - b[1])) for b in text_blocks
        )
        coverage = round(min(1.0, covered / page_area), 3)
        coverages.append(coverage)

        native_text = page.get_text("text") or ""
        regions = _pdf_regions(text_blocks, rect.width, rect.height)
        has_tables = _detect_tables(page)
        any_tables = any_tables or has_tables

        page_ocr_used = False
        page_ocr_conf: float | None = None

        # Conditional OCR: only when the text layer is effectively absent.
        if coverage < settings.text_layer_floor and len(native_text.strip()) < 40:
            if ocr.is_available():
                try:
                    pix = page.get_pixmap(dpi=200)
                    result = ocr.run(pix.tobytes("png"))
                    if result.text.strip():
                        native_text = result.text
                        page_ocr_used = True
                        page_ocr_conf = result.confidence
                        ocr_scores.append(result.confidence)
                        any_ocr = True
                except ocr.OcrUnavailable:
                    warnings.append("OCR backend unavailable")
                except Exception as exc:  # pragma: no cover - engine specific
                    log.warning("OCR failed on page %s: %s", index + 1, exc)
                    warnings.append(f"OCR failed on page {index + 1}")
            else:
                warnings.append(
                    f"Page {index + 1} appears to be a scan but no OCR backend is installed"
                )

        pages.append(
            ExtractedPage(
                page_number=index + 1,
                text=_normalise(native_text),
                width_pt=round(rect.width, 2),
                height_pt=round(rect.height, 2),
                ocr_used=page_ocr_used,
                ocr_confidence=page_ocr_conf,
                text_layer_coverage=coverage,
                has_tables=has_tables,
                regions=regions,
            )
        )

    doc.close()

    mean_coverage = round(sum(coverages) / len(coverages), 3) if coverages else 0.0
    mean_ocr = round(sum(ocr_scores) / len(ocr_scores), 3) if ocr_scores else None
    requires_ocr = mean_coverage < settings.text_layer_floor

    extraction = Extraction(
        pages=pages,
        method="pymupdf+ocr" if any_ocr else "pymupdf",
        metadata=meta,
        requires_ocr=requires_ocr,
        ocr_used=any_ocr,
        ocr_confidence=mean_ocr,
        text_layer_coverage=mean_coverage,
        has_tables=any_tables,
        warnings=warnings,
    )
    extraction.language = detect_language(extraction.text)

    if not extraction.text.strip():
        if requires_ocr and not ocr.is_available():
            raise ExtractionError(
                "OCR_UNAVAILABLE",
                "This PDF has no text layer and no OCR backend is installed on the "
                "server, so its contents cannot be read.",
            )
        if mean_ocr is not None and mean_ocr < settings.ocr_confidence_floor:
            raise ExtractionError(
                "OCR_LOW_QUALITY",
                f"Scan quality is too low to read reliably (mean page confidence "
                f"{mean_ocr:.2f}, floor {settings.ocr_confidence_floor:.2f}).",
            )
        raise ExtractionError(
            "NO_TEXT_EXTRACTED", "No readable text could be extracted from this PDF."
        )

    if mean_ocr is not None and mean_ocr < settings.ocr_confidence_floor:
        raise ExtractionError(
            "OCR_LOW_QUALITY",
            f"Scan quality is too low to read reliably (mean page confidence "
            f"{mean_ocr:.2f}, floor {settings.ocr_confidence_floor:.2f}).",
        )

    return extraction


def _pdf_regions(blocks, width: float, height: float) -> list[dict]:
    """Normalised 0-1 bounding boxes so the frontend overlay is resolution
    independent."""
    regions = []
    w = max(1.0, width)
    h = max(1.0, height)
    for i, b in enumerate(blocks[:60]):
        x0, y0, x1, y1 = b[0], b[1], b[2], b[3]
        text = (b[4] or "").strip()
        if not text:
            continue
        is_heading = bool(HEADING_RE.match(text.split("\n")[0].strip()))
        regions.append(
            {
                "id": f"r{i}",
                "label": text.split("\n")[0][:80],
                "kind": "heading" if is_heading else "body",
                "bbox": {
                    "x": round(max(0.0, x0 / w), 4),
                    "y": round(max(0.0, y0 / h), 4),
                    "w": round(min(1.0, (x1 - x0) / w), 4),
                    "h": round(min(1.0, (y1 - y0) / h), 4),
                },
                "confidence": 0.9 if is_heading else 0.75,
            }
        )
    return regions


def _detect_tables(page) -> bool:
    try:
        finder = page.find_tables()
        return bool(getattr(finder, "tables", []))
    except Exception:  # pragma: no cover - PyMuPDF version differences
        return False


# ----------------------------------------------------------------- image ---

def _extract_image(data: bytes) -> Extraction:
    width = height = None
    try:
        import io

        from PIL import Image

        with Image.open(io.BytesIO(data)) as im:
            width, height = im.size
    except Exception as exc:
        raise ExtractionError("CORRUPT_FILE", "The image could not be read.") from exc

    if not ocr.is_available():
        raise ExtractionError(
            "OCR_UNAVAILABLE",
            "Images require OCR, and no OCR backend is installed on the server.",
        )
    try:
        result = ocr.run(data)
    except ocr.OcrUnavailable as exc:
        raise ExtractionError("OCR_UNAVAILABLE", str(exc)) from exc

    if result.confidence < settings.ocr_confidence_floor:
        raise ExtractionError(
            "OCR_LOW_QUALITY",
            f"Scan quality is too low to read reliably (confidence "
            f"{result.confidence:.2f}, floor {settings.ocr_confidence_floor:.2f}). "
            "Re-scan at 300 dpi or higher.",
        )

    text = _normalise(result.text)
    return Extraction(
        pages=[
            ExtractedPage(
                page_number=1,
                text=text,
                width_pt=float(width) if width else None,
                height_pt=float(height) if height else None,
                ocr_used=True,
                ocr_confidence=result.confidence,
                text_layer_coverage=0.0,
            )
        ],
        method=f"ocr:{result.engine}",
        requires_ocr=True,
        ocr_used=True,
        ocr_confidence=result.confidence,
        text_layer_coverage=0.0,
        language=detect_language(text),
    )


# ------------------------------------------------------------------ docx ---

def _extract_docx(data: bytes) -> Extraction:
    try:
        import io

        from docx import Document as DocxDocument
    except ImportError as exc:  # pragma: no cover
        raise ExtractionError("EXTRACTOR_MISSING", "python-docx is not installed.") from exc

    try:
        doc = DocxDocument(io.BytesIO(data))
    except Exception as exc:
        raise ExtractionError("CORRUPT_FILE", "The DOCX file could not be read.") from exc

    parts: list[str] = []
    for para in doc.paragraphs:
        text = para.text.strip()
        if not text:
            continue
        style = (para.style.name or "").lower() if para.style else ""
        parts.append(text.upper() if style.startswith("heading") else text)

    has_tables = bool(doc.tables)
    for table in doc.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells]
            if any(cells):
                parts.append(" | ".join(cells))

    body = _normalise("\n".join(parts))
    if not body.strip():
        raise ExtractionError("NO_TEXT_EXTRACTED", "The document contains no text.")

    core = doc.core_properties
    meta = {
        k: str(v)
        for k, v in {
            "title": core.title,
            "author": core.author,
            "subject": core.subject,
            "created": core.created,
        }.items()
        if v
    }

    # DOCX has no fixed pagination; ~3000 chars approximates a rendered page and
    # keeps citation page numbers meaningful.
    pages = [
        ExtractedPage(page_number=i + 1, text=chunk, text_layer_coverage=1.0, has_tables=has_tables)
        for i, chunk in enumerate(_paginate(body, 3000))
    ]
    return Extraction(
        pages=pages,
        method="python-docx",
        metadata=meta,
        text_layer_coverage=1.0,
        has_tables=has_tables,
        language=detect_language(body),
        warnings=["DOCX pagination is approximated at ~3000 characters per page"],
    )


# ------------------------------------------------------------ text/email ---

def _extract_text(data: bytes) -> Extraction:
    text = _decode(data)
    if not text.strip():
        raise ExtractionError("NO_TEXT_EXTRACTED", "The file is empty.")
    body = _normalise(text)
    pages = [
        ExtractedPage(page_number=i + 1, text=chunk, text_layer_coverage=1.0)
        for i, chunk in enumerate(_paginate(body, 3000))
    ]
    return Extraction(
        pages=pages,
        method="plaintext",
        text_layer_coverage=1.0,
        language=detect_language(body),
    )


def _extract_email(data: bytes) -> Extraction:
    import email
    from email import policy

    try:
        msg = email.message_from_bytes(data, policy=policy.default)
    except Exception as exc:
        raise ExtractionError("CORRUPT_FILE", "The email could not be parsed.") from exc

    headers = {
        k: str(msg.get(k))
        for k in ("From", "To", "Cc", "Subject", "Date")
        if msg.get(k)
    }
    try:
        part = msg.get_body(preferencelist=("plain", "html"))
        body = part.get_content() if part else ""
    except Exception:
        body = ""

    if not body.strip():
        raise ExtractionError("NO_TEXT_EXTRACTED", "The email has no readable body.")

    header_block = "\n".join(f"{k}: {v}" for k, v in headers.items())
    text = _normalise(f"{header_block}\n\n{body}")
    pages = [
        ExtractedPage(page_number=i + 1, text=chunk, text_layer_coverage=1.0)
        for i, chunk in enumerate(_paginate(text, 3000))
    ]
    return Extraction(
        pages=pages,
        method="rfc822",
        metadata=headers,
        text_layer_coverage=1.0,
        language=detect_language(text),
    )


# ---------------------------------------------------------------- helpers ---

def _decode(data: bytes) -> str:
    try:
        from charset_normalizer import from_bytes

        best = from_bytes(data).best()
        if best is not None:
            return str(best)
    except Exception:  # pragma: no cover
        pass
    for enc in ("utf-8", "utf-16", "cp1252", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _normalise(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("­", "").replace("﻿", "")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _paginate(text: str, size: int) -> list[str]:
    if len(text) <= size:
        return [text]
    out, buf, count = [], [], 0
    for para in text.split("\n\n"):
        if count + len(para) > size and buf:
            out.append("\n\n".join(buf))
            buf, count = [], 0
        buf.append(para)
        count += len(para) + 2
    if buf:
        out.append("\n\n".join(buf))
    return out


#: Stop-word profiles for cheap multilingual detection. A statistical model
#: would be better but adds a heavy dependency for a low-stakes metadata field.
_LANG_MARKERS = {
    "en": {"the", "and", "of", "to", "in", "is", "that", "was", "for", "with"},
    "de": {"der", "die", "und", "das", "ist", "nicht", "mit", "von", "den", "wurde"},
    "fr": {"le", "la", "les", "et", "de", "des", "une", "est", "pour", "dans"},
    "es": {"el", "la", "los", "de", "que", "en", "por", "una", "para", "con"},
    "it": {"il", "la", "che", "di", "per", "una", "sono", "con", "del", "non"},
    "nl": {"de", "het", "een", "van", "en", "is", "op", "met", "voor", "niet"},
    "pt": {"de", "que", "para", "com", "uma", "por", "dos", "nao", "mais", "como"},
}


def detect_language(text: str, *, min_chars: int = 60) -> str | None:
    if not text or len(text) < min_chars:
        return None
    words = re.findall(r"[a-zà-öø-ÿ]+", text.lower())[:800]
    if not words:
        return None
    counts = {
        lang: sum(1 for w in words if w in markers)
        for lang, markers in _LANG_MARKERS.items()
    }
    lang, hits = max(counts.items(), key=lambda kv: kv[1])
    return lang if hits >= max(3, len(words) * 0.01) else None
