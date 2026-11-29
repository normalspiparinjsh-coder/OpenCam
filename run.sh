#!/usr/bin/env bash
# One-command setup + start. Needs no Homebrew and no Docker.
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  if ! command -v uv >/dev/null; then
    python3 -m venv .uv-bootstrap && .uv-bootstrap/bin/pip install -q uv
    UV=.uv-bootstrap/bin/uv
  else UV=uv; fi
  $UV venv --python 3.12 .venv
  $UV pip install --python .venv/bin/python -r requirements.txt
fi
[ -f config.yaml ] || { cp config.example.yaml config.yaml; echo "Created config.yaml - edit your cameras."; }
[ -f .env ] || { cp .env.example .env; chmod 600 .env; echo "Created .env - add your camera password."; }
exec .venv/bin/python -m opencam "$@"
