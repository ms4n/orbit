#!/bin/sh
# A throwaway Postgres for development, in ./.pgdata (git-ignored), on port
# 5433 so it never clashes with a Postgres you already run on 5432.
#
#   pnpm dev:db            start (creates the cluster and the "orbit" database the first time)
#   pnpm dev:db stop
#   pnpm dev:db status
#
# Then put DATABASE_URL=postgres://$USER@localhost:5433/orbit in .env and run
# `pnpm db:migrate`. Needs initdb/pg_ctl on PATH (brew install postgresql@16),
# or use Docker: docker run -d -p 5433:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16
set -eu
cd "$(dirname "$0")/.."
DATA="$PWD/.pgdata"
PORT="${DEV_PG_PORT:-5433}"
# Postgres refuses to start on macOS without a valid locale in the environment.
export LC_ALL="${LC_ALL:-en_US.UTF-8}"

case "${1:-start}" in
  start)
    if [ ! -d "$DATA" ]; then
      initdb -D "$DATA" -E UTF8 --auth=trust >/dev/null
      echo "created cluster in $DATA"
    fi
    if pg_ctl -D "$DATA" status >/dev/null 2>&1; then
      echo "already running on port $PORT"
    else
      pg_ctl -D "$DATA" -o "-p $PORT -k $DATA" -l "$DATA/server.log" -w start >/dev/null
      echo "started on port $PORT"
    fi
    psql -h localhost -p "$PORT" -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = 'orbit'" | grep -q 1 \
      || { createdb -h localhost -p "$PORT" orbit && echo "created database orbit"; }
    echo "DATABASE_URL=postgres://$(whoami)@localhost:$PORT/orbit"
    ;;
  stop) pg_ctl -D "$DATA" -m fast stop ;;
  status) pg_ctl -D "$DATA" status ;;
  *) echo "usage: $0 [start|stop|status]" >&2; exit 1 ;;
esac
