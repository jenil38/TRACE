"""Answer generation, behind one interface.

Default is `extractive`: an answer composed strictly from retrieved spans, with
no LLM in the loop. That is a deliberate choice, not a placeholder — it makes
the product runnable with zero API keys, makes tests deterministic, and makes
the grounding guarantee structural rather than promised. An LLM provider can be
enabled with a key; it passes through the identical citation-binding filter, so
neither path can emit an uncited claim.
"""

from __future__ import annotations

import logging
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass, field

from app.core.config import settings
from app.intelligence.safety import SYSTEM_PROMPT

log = logging.getLogger(__name__)

SENT_RE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9£$€])")


@dataclass
class GeneratedAnswer:
    text: str
    sections: list[dict] = field(default_factory=list)
    generator: str = "extractive"
    model_id: str = "eci-extractive-v1"
    used_sources: list[str] = field(default_factory=list)
    #: Exact counts when the provider reports them. Left as None by generators
    #: that do not, so the telemetry row can mark itself estimated rather than
    #: presenting a character-derived guess as a measurement.
    input_tokens: int | None = None
    output_tokens: int | None = None


class Generator(ABC):
    name: str
    model_id: str

    @abstractmethod
    def generate(
        self, *, question: str, context: str, snippets: list[dict], mode: str
    ) -> GeneratedAnswer: ...


class ExtractiveGenerator(Generator):
    """Selects and orders the spans that actually answer the question.

    Every sentence emitted is lifted verbatim from a retrieved chunk, so the
    citation-binding filter downstream can never drop it for lack of support.
    """

    name = "extractive"
    model_id = "eci-extractive-v1"

    def generate(
        self, *, question: str, context: str, snippets: list[dict], mode: str
    ) -> GeneratedAnswer:
        if not snippets:
            return GeneratedAnswer(text="", generator=self.name, model_id=self.model_id)

        q_terms = {
            t
            for t in re.findall(r"[a-z0-9]{3,}", question.lower())
            if t not in {"the", "and", "what", "which", "does", "was", "were", "for"}
        }

        # `safeText` is the neutralised copy of the chunk. Selecting from it
        # rather than from the raw text is what stops an instruction embedded in
        # an uploaded document being lifted verbatim into the answer: the hosted
        # generator already received the neutralised `context`, but this one
        # read `snippets` directly and so bypassed the safety layer entirely.
        # `text` stays raw, because citation quotes must show what the document
        # actually says.
        def selectable(snip: dict) -> str:
            return snip.get("safeText") or snip["text"]

        scored: list[tuple[float, str, dict]] = []
        for snip in snippets:
            for sentence in _sentences(selectable(snip)):
                if len(sentence) < 25 or len(sentence) > 420:
                    continue
                lowered = sentence.lower()
                overlap = sum(1 for t in q_terms if t in lowered)
                if not overlap and snip["rank"] > 3:
                    continue
                density = overlap / max(1, len(q_terms))
                # rank of the source chunk still matters: a weak sentence from
                # the top chunk usually beats a keyword-stuffed one from rank 8
                rank_weight = 1.0 / (1.0 + 0.35 * (snip["rank"] - 1))
                numeric_bonus = 0.12 if re.search(r"\d", sentence) else 0.0
                scored.append(
                    (density * 0.6 + rank_weight * 0.4 + numeric_bonus, sentence, snip)
                )

        if not scored:
            # fall back to the leading span of the best chunk rather than nothing
            best = snippets[0]
            lead = _sentences(selectable(best))[:2]
            scored = [(0.3, s, best) for s in lead if s]

        scored.sort(key=lambda row: -row[0])

        chosen: list[tuple[str, dict]] = []
        seen: set[str] = set()
        used_sources: list[str] = []
        for _, sentence, snip in scored:
            key = re.sub(r"\W+", "", sentence.lower())[:80]
            if key in seen:
                continue
            seen.add(key)
            chosen.append((sentence, snip))
            if snip["label"] not in used_sources:
                used_sources.append(snip["label"])
            if len(chosen) >= 6:
                break

        sections = [
            {
                "text": sentence.strip(),
                "source": snip["label"],
                "chunkId": snip["chunkId"],
                "documentId": snip["documentId"],
                "page": snip["page"],
                "relevance": snip["score"],
            }
            for sentence, snip in chosen
        ]
        body = " ".join(s["text"] for s in sections)
        return GeneratedAnswer(
            text=body,
            sections=sections,
            generator=self.name,
            model_id=self.model_id,
            used_sources=used_sources,
        )


class AnthropicGenerator(Generator):  # pragma: no cover - requires network + key
    name = "anthropic"

    def __init__(self, api_key: str, model: str):
        self.api_key = api_key
        self.model_id = model

    def generate(
        self, *, question: str, context: str, snippets: list[dict], mode: str
    ) -> GeneratedAnswer:
        import httpx

        user_block = (
            f"Investigation mode: {mode}\n\n"
            f"Question: {question}\n\n"
            f"Evidence:\n{context}\n\n"
            "Answer using only the evidence above. After each factual claim, put "
            "the evidence source label in square brackets, e.g. [S1]."
        )
        response = httpx.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": self.api_key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": self.model_id,
                "max_tokens": 1024,
                "system": SYSTEM_PROMPT,
                "messages": [{"role": "user", "content": user_block}],
            },
            timeout=90.0,
        )
        response.raise_for_status()
        payload = response.json()
        text = "".join(
            block.get("text", "") for block in payload.get("content", [])
        ).strip()

        by_label = {s["label"]: s for s in snippets}
        sections = []
        for sentence in _sentences(text):
            labels = re.findall(r"\[(S\d+)\]", sentence)
            snip = by_label.get(labels[0]) if labels else None
            sections.append(
                {
                    "text": re.sub(r"\s*\[S\d+\]", "", sentence).strip(),
                    "source": snip["label"] if snip else None,
                    "chunkId": snip["chunkId"] if snip else None,
                    "documentId": snip["documentId"] if snip else None,
                    "page": snip["page"] if snip else None,
                    "relevance": snip["score"] if snip else 0.0,
                }
            )
        usage = payload.get("usage") or {}
        return GeneratedAnswer(
            text=re.sub(r"\s*\[S\d+\]", "", text).strip(),
            sections=sections,
            generator=self.name,
            model_id=self.model_id,
            used_sources=[s["source"] for s in sections if s.get("source")],
            input_tokens=usage.get("input_tokens"),
            output_tokens=usage.get("output_tokens"),
        )


def get_generator() -> Generator:
    provider = settings.generator_provider.lower()
    if provider == "anthropic" and settings.anthropic_api_key:
        return AnthropicGenerator(settings.anthropic_api_key, settings.generator_model)
    if provider != "extractive":
        log.warning("generator_provider=%s unavailable; using extractive", provider)
    return ExtractiveGenerator()


def _sentences(text: str) -> list[str]:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return []
    return [s.strip() for s in SENT_RE.split(cleaned) if s.strip()]
