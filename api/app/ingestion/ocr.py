"""OCR engine abstraction.

OCR is conditional, never universal: running it over a born-digital PDF discards
exact text and reintroduces character errors (docs/09 §2). The engine is also
optional - when no OCR backend is installed the document reports a specific,
actionable failure code rather than silently producing empty text.
"""

from __future__ import annotations

import logging
import shutil
from dataclasses import dataclass
from functools import lru_cache

log = logging.getLogger(__name__)


@dataclass
class OcrResult:
    text: str
    confidence: float
    engine: str


class OcrUnavailable(RuntimeError):
    """No OCR backend is installed on this host."""


@lru_cache(maxsize=1)
def available_engine() -> str | None:
    """Resolve an OCR backend once. `tesseract` needs both the Python binding
    and the system binary; missing either means unavailable."""
    try:
        import pytesseract  # noqa: F401
    except ImportError:
        pass
    else:
        if shutil.which("tesseract"):
            return "tesseract"

    try:
        from rapidocr_onnxruntime import RapidOCR  # noqa: F401
    except ImportError:
        pass
    else:
        return "rapidocr"

    return None


def is_available() -> bool:
    return available_engine() is not None


def run(image_bytes: bytes, *, language: str = "eng") -> OcrResult:
    """OCR a single page image. Raises OcrUnavailable when no backend exists."""
    engine = available_engine()
    if engine is None:
        raise OcrUnavailable(
            "No OCR backend is installed. Install Tesseract (and pytesseract) or "
            "rapidocr-onnxruntime to enable scanned-document processing."
        )
    if engine == "tesseract":
        return _tesseract(image_bytes, language)
    return _rapidocr(image_bytes)


def _tesseract(image_bytes: bytes, language: str) -> OcrResult:
    import io

    import pytesseract
    from PIL import Image

    image = _preprocess(Image.open(io.BytesIO(image_bytes)))
    data = pytesseract.image_to_data(
        image, lang=language, output_type=pytesseract.Output.DICT
    )
    words, confidences = [], []
    for text, conf in zip(data.get("text", []), data.get("conf", []), strict=False):
        if not text or not text.strip():
            continue
        words.append(text)
        try:
            c = float(conf)
        except (TypeError, ValueError):
            continue
        if c >= 0:
            confidences.append(c / 100.0)

    mean = sum(confidences) / len(confidences) if confidences else 0.0
    return OcrResult(text=" ".join(words), confidence=round(mean, 3), engine="tesseract")


def _rapidocr(image_bytes: bytes) -> OcrResult:
    import io

    import numpy as np
    from PIL import Image
    from rapidocr_onnxruntime import RapidOCR

    engine = RapidOCR()
    image = _preprocess(Image.open(io.BytesIO(image_bytes)))
    result, _ = engine(np.array(image))
    if not result:
        return OcrResult(text="", confidence=0.0, engine="rapidocr")

    lines = [row[1] for row in result]
    scores = [float(row[2]) for row in result if len(row) > 2]
    mean = sum(scores) / len(scores) if scores else 0.0
    return OcrResult(text="\n".join(lines), confidence=round(mean, 3), engine="rapidocr")


def _preprocess(image):
    """Deskew-lite: greyscale, upscale small scans, autocontrast.

    Full deskew/denoise needs OpenCV; these three steps recover most of the
    accuracy on the low-DPI scans that dominate claim documents.
    """
    from PIL import Image, ImageOps

    image = image.convert("L")
    if min(image.size) < 1000:
        scale = max(1.0, 1400 / max(1, min(image.size)))
        image = image.resize(
            (int(image.width * scale), int(image.height * scale)), Image.LANCZOS
        )
    return ImageOps.autocontrast(image)
