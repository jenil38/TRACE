"""Document processing: detection, extraction, chunking, entities."""

from __future__ import annotations

import pytest

from app.ingestion.chunking import chunk_pages, estimate_tokens
from app.ingestion.detect import UnsupportedFileType, sniff, validate_upload
from app.ingestion.entities import extract_entities, normalise, parse_date
from app.ingestion.extract import ExtractedPage, ExtractionError, detect_language, extract


class TestTypeDetection:
    def test_pdf_by_magic_bytes(self, pdf_bytes):
        detected = sniff(pdf_bytes, "anything.txt")
        assert detected.mime_type == "application/pdf"
        assert detected.detected_from == "magic"

    def test_extension_is_not_trusted_over_magic(self, pdf_bytes):
        """A .txt extension on PDF bytes must still be detected as a PDF."""
        assert sniff(pdf_bytes, "evil.txt").family == "pdf"

    def test_png_jpeg_detection(self):
        assert sniff(b"\x89PNG\r\n\x1a\n" + b"\x00" * 32).mime_type == "image/png"
        assert sniff(b"\xff\xd8\xff\xe0" + b"\x00" * 32).mime_type == "image/jpeg"

    def test_plain_text_heuristic(self):
        assert sniff(b"Just some readable text content here.", "notes").family == "text"

    def test_binary_without_extension_is_rejected(self):
        with pytest.raises(UnsupportedFileType):
            sniff(b"\x00\x01\x02\x03" * 64, "mystery")

    def test_zip_that_is_not_docx_is_rejected(self):
        with pytest.raises(UnsupportedFileType):
            sniff(b"PK\x03\x04" + b"\x00" * 100, "archive.zip")

    def test_empty_upload_rejected(self):
        with pytest.raises(ValueError, match="empty"):
            validate_upload(b"", "x.pdf", 1024)

    def test_oversize_upload_rejected(self):
        with pytest.raises(ValueError, match="limit"):
            validate_upload(b"x" * 2048, "x.txt", 1024)


class TestPdfExtraction:
    def test_native_pdf_has_text_layer(self, pdf_bytes):
        result = extract(pdf_bytes, "pdf", "claim.pdf")
        assert result.method == "pymupdf"
        assert result.ocr_used is False
        assert result.text_layer_coverage > 0.05
        assert "MV-771254" in result.text
        assert result.pages[0].width_pt > 0

    def test_page_regions_are_normalised(self, pdf_bytes):
        result = extract(pdf_bytes, "pdf", "claim.pdf")
        regions = result.pages[0].regions
        assert regions
        for r in regions:
            box = r["bbox"]
            assert 0 <= box["x"] <= 1 and 0 <= box["y"] <= 1
            assert 0 < box["w"] <= 1 and 0 < box["h"] <= 1

    def test_headings_are_detected(self, pdf_bytes):
        result = extract(pdf_bytes, "pdf", "claim.pdf")
        kinds = {r["kind"] for r in result.pages[0].regions}
        assert "heading" in kinds

    def test_scanned_pdf_has_no_text_layer(self, scanned_pdf_bytes):
        """Whether OCR is installed or not, the *detection* must be correct."""
        from app.ingestion import ocr

        if ocr.is_available():
            result = extract(scanned_pdf_bytes, "pdf", "scan.pdf")
            assert result.requires_ocr is True
            assert result.ocr_used is True
            assert result.text_layer_coverage < 0.05
        else:
            with pytest.raises(ExtractionError) as exc:
                extract(scanned_pdf_bytes, "pdf", "scan.pdf")
            assert exc.value.code in {"OCR_UNAVAILABLE", "NO_TEXT_EXTRACTED"}

    def test_corrupt_pdf_raises_named_error(self):
        with pytest.raises(ExtractionError) as exc:
            extract(b"%PDF-1.4\nbroken garbage", "pdf", "broken.pdf")
        assert exc.value.code in {"CORRUPT_FILE", "NO_TEXT_EXTRACTED"}

    def test_metadata_is_captured(self, pdf_bytes):
        result = extract(pdf_bytes, "pdf", "claim.pdf")
        assert result.metadata.get("title")


class TestOtherFormats:
    def test_plain_text(self):
        result = extract(b"Policy MV-771254 was issued.\n\nSecond paragraph.", "text", "n.txt")
        assert "MV-771254" in result.text
        assert result.method == "plaintext"
        assert result.text_layer_coverage == 1.0

    def test_email_headers_are_preserved(self):
        raw = b"From: a@b.test\nTo: c@d.test\nSubject: Claim\n\nThe body text."
        result = extract(raw, "email", "m.eml")
        assert "Subject: Claim" in result.text
        assert result.metadata["From"] == "a@b.test"

    def test_empty_text_file_raises(self):
        with pytest.raises(ExtractionError) as exc:
            extract(b"   \n  ", "text", "empty.txt")
        assert exc.value.code == "NO_TEXT_EXTRACTED"

    def test_unsupported_family(self):
        with pytest.raises(ExtractionError) as exc:
            extract(b"x", "video", "a.mp4")
        assert exc.value.code == "UNSUPPORTED_TYPE"


class TestLanguageDetection:
    def test_english(self):
        assert detect_language(
            "The insured shall notify the insurer of any loss or damage within "
            "48 hours of becoming aware of it, and this is the requirement."
        ) == "en"

    def test_german(self):
        assert detect_language(
            "Der Versicherte ist verpflichtet, den Schaden zu melden und das "
            "ist nicht mit der Frist von 48 Stunden vereinbar, wurde gesagt."
        ) == "de"

    def test_short_text_is_undetermined(self):
        assert detect_language("Hello") is None


class TestChunking:
    def _pages(self):
        return [
            ExtractedPage(
                page_number=1,
                text=(
                    "1. INCIDENT DETAILS\n"
                    "Loss occurred 08/11/2024 at approximately 18:40 hrs on the A419.\n"
                    "Road conditions were clear and dry throughout the journey.\n"
                    "2. VEHICLE DETAILS\n"
                    "Vehicle: 2019 Volvo XC40 registration LX19 KTR was inspected.\n"
                    "Odometer at time of loss: 41,200 miles recorded by the driver.\n"
                    "3. DECLARATION\n"
                    "Claimed amount: GBP 18,400.00 as declared on this form today.\n"
                ),
                text_layer_coverage=0.9,
            )
        ]

    def test_structure_aware_splits_on_headings(self):
        chunks = chunk_pages(self._pages(), strategy="structure", target_tokens=60)
        assert len(chunks) >= 2
        assert any(c.heading and "VEHICLE" in c.heading for c in chunks)

    def test_section_path_is_recorded(self):
        chunks = chunk_pages(self._pages(), strategy="structure", target_tokens=60)
        assert any(c.section_path for c in chunks)

    def test_every_chunk_keeps_its_page(self):
        for strategy in ("structure", "fixed"):
            for chunk in chunk_pages(self._pages(), strategy=strategy, target_tokens=40):
                assert chunk.page_number == 1

    def test_fixed_strategy_produces_overlapping_windows(self):
        chunks = chunk_pages(self._pages(), strategy="fixed", target_tokens=30, overlap_tokens=8)
        assert len(chunks) > 1
        assert all(c.strategy == "fixed" for c in chunks)

    def test_checksums_are_stable_and_unique(self):
        a = chunk_pages(self._pages(), strategy="structure", target_tokens=60)
        b = chunk_pages(self._pages(), strategy="structure", target_tokens=60)
        assert [c.checksum for c in a] == [c.checksum for c in b]
        assert len({c.checksum for c in a}) == len(a)

    def test_token_and_char_counts_are_set(self):
        for chunk in chunk_pages(self._pages(), target_tokens=60):
            assert chunk.token_count > 0
            assert chunk.char_count == len(chunk.content)

    def test_empty_pages_produce_no_chunks(self):
        assert chunk_pages([ExtractedPage(page_number=1, text="   ")]) == []

    def test_token_estimate_is_proportional(self):
        assert estimate_tokens("a" * 400) == 100


class TestEntityExtraction:
    TEXT = (
        "Policy number: MV-771254. Claim reference CLM-2024-88431.\n"
        "Insured: Rachel Whitfield, contact r.whitfield@example-mail.test.\n"
        "Loss occurred 08/11/2024 at 18:40 near Cricklade.\n"
        "Vehicle registration LX19 KTR, odometer 41,200 miles.\n"
        "Invoice number: INV-20412 from Kestrel Autoworks Ltd.\n"
        "Claimed amount: £18,400.00.\n"
    )

    def _by_type(self):
        hits = extract_entities(self.TEXT, page_number=1)
        out: dict[str, list[str]] = {}
        for h in hits:
            out.setdefault(h.entity_type, []).append(h.value)
        return out

    def test_all_required_types_are_found(self):
        found = self._by_type()
        for required in ("POLICY_NUMBER", "CLAIM_ID", "INVOICE_NUMBER",
                         "MONEY", "DATE", "EMAIL", "VEHICLE", "MEASURE"):
            assert required in found, f"missing {required}: {sorted(found)}"

    def test_people_and_orgs_detected(self):
        found = self._by_type()
        assert any("Whitfield" in v for v in found.get("PERSON", []))
        assert any("Kestrel" in v for v in found.get("ORG", []))

    def test_page_number_is_carried(self):
        assert all(h.page_number == 1 for h in extract_entities(self.TEXT, page_number=1))

    def test_context_is_captured_for_review(self):
        assert all(h.context for h in extract_entities(self.TEXT, page_number=1))

    def test_identifier_normalisation_ignores_formatting(self):
        assert normalise("POLICY_NUMBER", "MV-771254") == normalise("POLICY_NUMBER", "mv 771254")

    def test_money_normalises_to_decimal(self):
        assert normalise("MONEY", "£18,400.00") == "18400.00"

    def test_measure_normalises_units(self):
        assert normalise("MEASURE", "41,200 mi") == "41200 miles"

    def test_structured_confidence_beats_heuristic(self):
        hits = {h.entity_type: h.confidence for h in extract_entities(self.TEXT)}
        assert hits["POLICY_NUMBER"] > hits.get("PERSON", 0)

    def test_spans_do_not_overlap_within_a_type(self):
        hits = extract_entities(self.TEXT)
        for etype in {h.entity_type for h in hits}:
            spans = sorted(
                (h.span_start, h.span_end) for h in hits if h.entity_type == etype
            )
            for (_, end), (start, _) in zip(spans, spans[1:], strict=False):
                assert start >= end


class TestDateParsing:
    @pytest.mark.parametrize(
        "text,expected",
        [
            ("08/11/2024", (2024, 11, 8)),
            ("2024-11-08", (2024, 11, 8)),
            ("8 November 2024", (2024, 11, 8)),
            ("November 8, 2024", (2024, 11, 8)),
            ("8th Nov 2024", (2024, 11, 8)),
        ],
    )
    def test_formats(self, text, expected):
        parsed = parse_date(text)
        assert parsed is not None
        assert (parsed.year, parsed.month, parsed.day) == expected

    def test_garbage_returns_none(self):
        assert parse_date("not a date at all") is None
