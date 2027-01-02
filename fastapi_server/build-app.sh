#!/usr/bin/env sh

python3 -m pip install --no-cache-dir pipx==1.22.0
PIPX_GLOBAL_BIN_DIR=/usr/bin python3 -m pipx install --global uv==0.14.0
export UV_CACHE_DIR=.uv
uv sync --locked
