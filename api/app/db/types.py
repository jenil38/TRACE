"""Dialect-portable column types.

PostgreSQL + pgvector is the production target. SQLite is supported so the whole
stack runs, seeds and tests without a database server — the embedding column
degrades to JSON text and similarity is computed in Python (db/vector_search.py).
The application code above this layer never branches on dialect.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

from sqlalchemy import JSON, String, Text, TypeDecorator
from sqlalchemy.dialects.postgresql import JSONB, UUID as PGUUID


class GUID(TypeDecorator):
    """UUID on PostgreSQL, 32-char hex string elsewhere."""

    impl = String(36)
    cache_ok = True

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql":
            return dialect.type_descriptor(PGUUID(as_uuid=False))
        return dialect.type_descriptor(String(36))

    def process_bind_param(self, value: Any, dialect) -> str | None:
        if value is None:
            return None
        if isinstance(value, uuid.UUID):
            return str(value)
        return str(value)

    def process_result_value(self, value: Any, dialect) -> str | None:
        return None if value is None else str(value)


class JSONDict(TypeDecorator):
    """JSONB on PostgreSQL, JSON elsewhere."""

    impl = JSON
    cache_ok = True

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql":
            return dialect.type_descriptor(JSONB())
        return dialect.type_descriptor(JSON())


class Embedding(TypeDecorator):
    """`vector(N)` on PostgreSQL (pgvector), JSON array elsewhere.

    Stored values are always plain Python lists of float at the ORM boundary,
    so callers are dialect-agnostic.
    """

    impl = Text
    cache_ok = True

    def __init__(self, dim: int | None = None, *args, **kwargs):
        # Optional so Alembic autogenerate can render `Embedding()`; the
        # configured dimension is the single source of truth anyway.
        from app.core.config import settings

        self.dim = dim or settings.embedding_dim
        super().__init__(*args, **kwargs)

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql":
            from pgvector.sqlalchemy import Vector  # imported lazily

            return dialect.type_descriptor(Vector(self.dim))
        return dialect.type_descriptor(Text())

    def process_bind_param(self, value: Any, dialect):
        if value is None:
            return None
        vec = [float(x) for x in value]
        if dialect.name == "postgresql":
            return vec
        return json.dumps(vec)

    def process_result_value(self, value: Any, dialect):
        if value is None:
            return None
        if dialect.name == "postgresql":
            return list(value)
        return json.loads(value)


def new_id() -> str:
    """UUIDv7 — time-ordered, so primary keys sort by creation and index well.

    Python 3.12 has no uuid7(), so it is assembled by hand: 48-bit millisecond
    timestamp, version nibble, then random bits with the RFC 4122 variant.
    """
    import os
    import time

    ms = int(time.time() * 1000) & 0xFFFFFFFFFFFF
    rand = int.from_bytes(os.urandom(10), "big")
    rand_a = (rand >> 62) & 0xFFF
    rand_b = rand & 0x3FFFFFFFFFFFFFFF
    value = (ms << 80) | (0x7 << 76) | (rand_a << 64) | (0b10 << 62) | rand_b
    return str(uuid.UUID(int=value))
