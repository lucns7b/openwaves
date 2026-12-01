#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
docker compose up -d --build --wait worker studio
echo 'Estúdio http://localhost:8765 · Sala http://localhost:8787'
