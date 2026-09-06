"""pgvector index + append-only ledger enforcement

PostgreSQL-only. On SQLite these are no-ops: there is no vector index (search
falls back to brute-force cosine in Python) and no per-role GRANT model.

Revision ID: b100pgvectorledger
Revises: a966d1d80c62
Create Date: 2026-08-26
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "b100pgvectorledger"
down_revision: str | None = "a966d1d80c62"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


LEDGER_GUARD = """
CREATE OR REPLACE FUNCTION eci_reject_ledger_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% is append-only; % is not permitted', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_case_event_append_only ON case_event;
CREATE TRIGGER trg_case_event_append_only
    BEFORE UPDATE OR DELETE ON case_event
    FOR EACH ROW EXECUTE FUNCTION eci_reject_ledger_mutation();

DROP TRIGGER IF EXISTS trg_audit_event_append_only ON audit_event;
CREATE TRIGGER trg_audit_event_append_only
    BEFORE UPDATE OR DELETE ON audit_event
    FOR EACH ROW EXECUTE FUNCTION eci_reject_ledger_mutation();
"""


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return

    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")

    # ANN index for cosine similarity. ivfflat is correct at this corpus size;
    # switch to HNSW past roughly 2M chunks.
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_chunk_embedding_cosine "
        "ON chunk USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100)"
    )
    # Lexical half of hybrid retrieval.
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_chunk_content_fts "
        "ON chunk USING gin (to_tsvector('english', content))"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_case_file_title_trgm "
        "ON case_file USING gin (title gin_trgm_ops)"
    )

    # The ledger's integrity claim is protected at the database level, not by
    # trusting the ORM (docs/12 §5).
    op.execute(LEDGER_GUARD)


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    op.execute("DROP TRIGGER IF EXISTS trg_audit_event_append_only ON audit_event")
    op.execute("DROP TRIGGER IF EXISTS trg_case_event_append_only ON case_event")
    op.execute("DROP FUNCTION IF EXISTS eci_reject_ledger_mutation()")
    op.execute("DROP INDEX IF EXISTS ix_chunk_embedding_cosine")
    op.execute("DROP INDEX IF EXISTS ix_chunk_content_fts")
    op.execute("DROP INDEX IF EXISTS ix_case_file_title_trgm")
