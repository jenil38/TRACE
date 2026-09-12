"""Embedding providers.

The default provider is local and dependency-free so the whole product runs,
seeds and tests with no API keys and no model download. It is *feature hashing
over word and character n-grams* - a signed random projection of a sublinear-TF
bag of n-grams onto a fixed-dimension unit sphere.

Be honest about what that buys: it captures lexical and morphological similarity
(shared words, stems, misspellings, numbers) but not deep paraphrase. That is
precisely why retrieval is hybrid and why the domain's decisive tokens - policy
numbers, VINs, invoice refs, clause references - are the ones it handles best.
Swap `ECI_EMBEDDING_PROVIDER=openai` for a true dense model; nothing above this
module changes.
"""

from __future__ import annotations

import hashlib
import logging
import math
import re
from abc import ABC, abstractmethod
from functools import lru_cache

from app.core.config import settings

log = logging.getLogger(__name__)

WORD_RE = re.compile(r"[a-z0-9]+(?:[.\-/][a-z0-9]+)*")

STOP = {
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "for", "is",
    "are", "was", "were", "be", "been", "it", "this", "that", "with", "as",
    "by", "from", "any", "all", "not", "no", "shall", "may", "will",
}


IDENT_RE = re.compile(r"^(?=.*\d)[a-z0-9][a-z0-9.\-/]{3,}$")


def _strip_separators(token: str) -> str:
    return re.sub(r"[.\-/]", "", token)


def _is_identifier(token: str) -> bool:
    """Mixed alphanumeric with at least one digit - a reference, not a word."""
    return bool(IDENT_RE.match(token))


class Embedder(ABC):
    name: str
    dim: int

    @abstractmethod
    def embed(self, texts: list[str]) -> list[list[float]]: ...

    def embed_one(self, text: str) -> list[float]:
        return self.embed([text])[0]


class LocalHashingEmbedder(Embedder):
    """Deterministic, offline, and identical across processes and restarts -
    which also makes retrieval tests reproducible."""

    def __init__(self, dim: int = 384):
        self.dim = dim
        self.name = f"eci-local-hashing-v1-{dim}"

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._vector(t) for t in texts]

    def _features(self, text: str) -> dict[str, float]:
        lowered = text.lower()
        words = WORD_RE.findall(lowered)
        counts: dict[str, float] = {}

        for w in words:
            if w in STOP or len(w) == 1:
                continue
            if _is_identifier(w):
                # Identifiers decide these cases, and their formatting is noise:
                # MV-771254 and MV771254 must hash to the SAME feature, weighted
                # above ordinary prose. Emitting the raw token here instead would
                # make the two spellings *less* similar, not more.
                counts[f"i:{_strip_separators(w)}"] = (
                    counts.get(f"i:{_strip_separators(w)}", 0.0) + 3.0
                )
            else:
                counts[f"w:{w}"] = counts.get(f"w:{w}", 0.0) + 1.0
            # stem-ish prefix helps match plurals and inflections
            if len(w) > 5:
                counts[f"p:{w[:5]}"] = counts.get(f"p:{w[:5]}", 0.0) + 0.5

        # bigrams carry a little word order
        for a, b in zip(words, words[1:], strict=False):
            if a in STOP and b in STOP:
                continue
            counts[f"b:{a}_{b}"] = counts.get(f"b:{a}_{b}", 0.0) + 0.7

        # character 4-grams over the compacted string: robust to OCR noise and
        # to identifier formatting (MV-771254 vs MV771254)
        compact = re.sub(r"[^a-z0-9]", "", lowered)[:4000]
        for i in range(0, max(0, len(compact) - 3)):
            g = compact[i : i + 4]
            counts[f"c:{g}"] = counts.get(f"c:{g}", 0.0) + 0.25

        return counts

    def _vector(self, text: str) -> list[float]:
        vec = [0.0] * self.dim
        if not text or not text.strip():
            return vec

        for feature, raw in self._features(text).items():
            digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
            index = int.from_bytes(digest[:4], "big") % self.dim
            sign = 1.0 if digest[4] & 1 else -1.0
            weight = 1.0 + math.log(raw) if raw > 1 else raw  # sublinear TF
            vec[index] += sign * weight

        norm = math.sqrt(sum(v * v for v in vec))
        if norm == 0:
            return vec
        return [round(v / norm, 6) for v in vec]


class OpenAIEmbedder(Embedder):  # pragma: no cover - requires network + key
    def __init__(self, api_key: str, model: str = "text-embedding-3-small", dim: int = 384):
        self.api_key = api_key
        self.model = model
        self.dim = dim
        self.name = f"openai:{model}:{dim}"

    def embed(self, texts: list[str]) -> list[list[float]]:
        import httpx

        response = httpx.post(
            "https://api.openai.com/v1/embeddings",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json={"model": self.model, "input": texts, "dimensions": self.dim},
            timeout=60.0,
        )
        response.raise_for_status()
        rows = sorted(response.json()["data"], key=lambda r: r["index"])
        return [r["embedding"] for r in rows]


@lru_cache(maxsize=1)
def get_embedder() -> Embedder:
    provider = settings.embedding_provider.lower()
    if provider == "openai" and settings.openai_api_key:
        return OpenAIEmbedder(settings.openai_api_key, dim=settings.embedding_dim)
    if provider == "openai":
        log.warning("embedding_provider=openai but no API key set; using local embedder")
    return LocalHashingEmbedder(dim=settings.embedding_dim)


def cosine(a: list[float], b: list[float]) -> float:
    """Both sides are L2-normalised by the providers, so this is a dot product;
    the norms are still computed defensively for externally supplied vectors."""
    if not a or not b:
        return 0.0
    dot = na = nb = 0.0
    for x, y in zip(a, b, strict=False):
        dot += x * y
        na += x * x
        nb += y * y
    if na == 0 or nb == 0:
        return 0.0
    return dot / math.sqrt(na * nb)
