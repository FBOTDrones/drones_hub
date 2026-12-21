#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
[ -d .venv ] || { python3 -m venv .venv; .venv/bin/pip install -r requirements.txt; }
[ -f .env ] && set -a && source .env && set +a
( sleep 2; xdg-open http://localhost:8000 2>/dev/null || open http://localhost:8000 2>/dev/null || true ) &
exec .venv/bin/python -m uvicorn backend.app:app --reload --port 8000
