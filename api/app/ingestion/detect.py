"""File type detection and upload validation.

Type is decided from magic bytes, never from the filename extension - an
attacker controls the extension, not the header. The extension is consulted
only for formats that have no mandatory signature (plain text, CSV, email),
because for every other accepted format a missing header means the file is
not that format, whatever it is called.
"""

from __future__ import annotations

from dataclasses import dataclass

MAX_PAGES = 500

SUPPORTED = {
    "application/pdf": "pdf",
    "image/png": "image",
    "image/jpeg": "image",
    "image/tiff": "image",
    "image/bmp": "image",
    "image/webp": "image",
    "text/plain": "text",
    "text/csv": "text",
    "message/rfc822": "email",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
}

#: Formats whose header is mandatory. If the magic check above did not fire,
#: the file is not one of these - so these extensions are never a fallback.
_SIGNED_EXTENSIONS = {
    ".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp", ".docx",
}

#: Extension is the only available signal for these: a .txt and a .csv are
#: byte-identical to a sniffer, and .eml has no fixed first line.
_EXT_HINT = {
    ".txt": "text/plain",
    ".md": "text/plain",
    ".log": "text/plain",
    ".csv": "text/csv",
    ".eml": "message/rfc822",
}

#: Leading bytes of executable and archive formats. Matched before anything
#: else so a payload cannot reach the extension logic by having no header we
#: recognise as a document.
_DANGEROUS_MAGIC: list[tuple[bytes, str]] = [
    (b"MZ", "application/vnd.microsoft.portable-executable"),
    (b"\x7fELF", "application/x-elf"),
    (b"\xca\xfe\xba\xbe", "application/java-vm"),
    (b"\xfe\xed\xfa\xce", "application/x-mach-binary"),
    (b"\xfe\xed\xfa\xcf", "application/x-mach-binary"),
    (b"\xcf\xfa\xed\xfe", "application/x-mach-binary"),
    (b"#!", "application/x-shellscript"),
    (b"Rar!\x1a\x07", "application/vnd.rar"),
    (b"7z\xbc\xaf\x27\x1c", "application/x-7z-compressed"),
    (b"\x1f\x8b", "application/gzip"),
    (b"\xd0\xcf\x11\xe0", "application/x-ole-storage"),  # legacy Office w/ macros
]


class UnsupportedFileType(ValueError):
    def __init__(self, detected: str):
        self.detected = detected
        super().__init__(f"Unsupported file type: {detected}")


class BlockedFileType(UnsupportedFileType):
    """Refused deliberately rather than merely unrecognised."""


@dataclass
class DetectedType:
    mime_type: str
    family: str
    detected_from: str


def extension_of(filename: str) -> str:
    return filename[filename.rfind(".") :].lower() if "." in filename else ""


def sniff(data: bytes, filename: str = "") -> DetectedType:
    head = data[:16]
    ext = extension_of(filename)

    for prefix, label in _DANGEROUS_MAGIC:
        if head.startswith(prefix):
            # A zip header is shared with docx, which is handled below; every
            # other entry here is refused outright.
            raise BlockedFileType(label)

    if head.startswith(b"%PDF-"):
        return DetectedType("application/pdf", "pdf", "magic")
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return DetectedType("image/png", "image", "magic")
    if head.startswith(b"\xff\xd8\xff"):
        return DetectedType("image/jpeg", "image", "magic")
    if head[:2] in (b"II", b"MM") and len(data) > 4 and head[2:4] in (b"\x2a\x00", b"\x00\x2a"):
        return DetectedType("image/tiff", "image", "magic")
    if head.startswith(b"BM"):
        return DetectedType("image/bmp", "image", "magic")
    if head.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return DetectedType("image/webp", "image", "magic")
    if head.startswith(b"PK\x03\x04"):
        # zip container - docx is the only one we accept, and the marker has to
        # be in the archive itself; the extension alone is not enough, because
        # any zip can be renamed .docx.
        if b"word/document.xml" in data[:8192] or b"word/" in data[:8192]:
            return DetectedType(
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "docx",
                "magic",
            )
        raise BlockedFileType("application/zip")

    # No recognised signature. A format that requires one is therefore ruled
    # out, no matter what the file is called.
    if ext in _SIGNED_EXTENSIONS:
        raise UnsupportedFileType(
            f"{ext} content without a valid {ext.lstrip('.')} header"
        )

    if ext in _EXT_HINT:
        mime = _EXT_HINT[ext]
        if b"\x00" in data[:4096]:
            # Binary payload wearing a text extension.
            raise UnsupportedFileType("application/octet-stream")
        return DetectedType(mime, SUPPORTED[mime], "extension")

    sample = data[:4096]
    if sample and _looks_textual(sample):
        return DetectedType("text/plain", "text", "heuristic")

    raise UnsupportedFileType("application/octet-stream")


def _looks_textual(sample: bytes) -> bool:
    if b"\x00" in sample:
        return False
    printable = sum(
        1 for b in sample if 32 <= b < 127 or b in (9, 10, 13) or b >= 160
    )
    return printable / max(1, len(sample)) > 0.85


def validate_upload(
    data: bytes, filename: str, max_bytes: int, blocked_extensions: list[str] | None = None
) -> DetectedType:
    if not data:
        raise ValueError("The uploaded file is empty.")
    if len(data) > max_bytes:
        raise ValueError(
            f"File exceeds the {max_bytes // (1024 * 1024)} MB upload limit."
        )

    ext = extension_of(filename)
    if blocked_extensions is None:
        from app.core.config import settings

        blocked_extensions = settings.blocked_extensions
    if ext and ext in blocked_extensions:
        raise BlockedFileType(f"{ext} files are not accepted")

    return sniff(data, filename)
