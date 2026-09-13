"""The migrations must build the schema on SQLite, not only on PostgreSQL.

The suite creates its tables with `Base.metadata.create_all`, so it never runs
Alembic, and CI applies the migrations only to PostgreSQL. That left a gap: the
initial migration issued `CREATE EXTENSION` unconditionally, which SQLite
rejects, and nothing noticed until a production-mode start on SQLite (which
must migrate, because `create_all` is disabled outside development) crashed
before serving a request.
"""

from __future__ import annotations

import os
import sqlite3
import subprocess
import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[2]


def test_upgrade_head_builds_the_schema_on_a_fresh_sqlite_database(tmp_path):
    db_path = tmp_path / "migrated.db"
    env = {
        **os.environ,
        "ECI_DATABASE_URL": f"sqlite:///{db_path.as_posix()}",
        "ECI_STORAGE_DIR": str(tmp_path / "documents"),
    }

    result = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=API_ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=180,
    )
    assert result.returncode == 0, result.stderr[-3000:]

    with sqlite3.connect(db_path) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    for required in ("case_file", "case_event", "audit_event", "document", "chunk", "job"):
        assert required in tables, f"migration did not create {required}"
