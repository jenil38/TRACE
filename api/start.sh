#!/bin/sh
# Single-process start for hosted demos: schema, demo data, then the API.
# The seed is idempotent, so a restart against a persistent database is a no-op.
set -e
alembic upgrade head
python -m app.scripts.seed
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}"
