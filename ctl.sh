#!/usr/bin/env bash
# Simple controller for the PR.SOCIAL runner (start/stop/restart/status/log).
# Usage: ./ctl.sh {start|stop|restart|status|log|logf}
set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
# Saat script disalin ke /usr/local/bin/prs, arahkan ke folder proyek di HOME.
if [ ! -f "$DIR/runner.js" ] && [ -f "$HOME/pr-social-autopilot/runner.js" ]; then
  DIR="$HOME/pr-social-autopilot"
fi
cd "$DIR" || exit 1

STATE_FILE="${STATE_FILE:-state-prsocial.json}"
LOG_FILE="$DIR/runner.log"
PATTERN='^node runner.js'

pids() {
  pgrep -f "$PATTERN" 2>/dev/null || true
}

do_status() {
  local p
  p="$(pids)"
  if [ -z "$p" ]; then
    echo "RUNNER TIDAK JALAN"
    return 1
  fi
  echo "RUNNER JALAN (PID: $(echo "$p" | tr '\n' ' '))"
  tail -n 3 "$LOG_FILE" 2>/dev/null || true
}

cleanup_locks() {
  rm -f profile-prsocial/lockfile profile-prsocial/SingletonLock 2>/dev/null || true
}

do_start() {
  local p
  p="$(pids)"
  if [ -n "$p" ]; then
    echo "Runner sudah jalan (PID: $(echo "$p" | tr '\n' ' ')), tidak dijalankan lagi."
    tail -n 3 "$LOG_FILE" 2>/dev/null || true
    return 0
  fi
  cleanup_locks
  local args=(runner.js)
  if [ -f "$STATE_FILE" ]; then
    args+=(--state "$STATE_FILE")
  fi
  setsid nohup node "${args[@]}" >> runner.nohup.log 2>&1 < /dev/null &
  sleep 3
  p="$(pids)"
  if [ -n "$p" ]; then
    echo "Runner dijalankan (PID: $(echo "$p" | tr '\n' ' '))."
  else
    echo "Gagal start. Cek runner.nohup.log:"
    tail -n 10 runner.nohup.log 2>/dev/null || true
    return 1
  fi
  tail -n 5 "$LOG_FILE" 2>/dev/null || true
}

do_stop() {
  local p i
  p="$(pids)"
  if [ -z "$p" ]; then
    cleanup_locks
    echo "STOPPED (memang tidak jalan)"
    return 0
  fi
  pkill -TERM -f "$PATTERN" 2>/dev/null || true
  for i in 1 2 3 4 5 6; do
    sleep 1
    [ -z "$(pids)" ] && break
  done
  p="$(pids)"
  if [ -n "$p" ]; then
    pkill -KILL -f "$PATTERN" 2>/dev/null || true
    sleep 1
  fi
  cleanup_locks
  if [ -z "$(pids)" ]; then
    echo "STOPPED"
  else
    echo "Masih ada proses: $(pids | tr '\n' ' ')"
    return 1
  fi
}

case "${1:-status}" in
  start) do_start ;;
  stop) do_stop ;;
  restart) do_stop; do_start ;;
  status) do_status ;;
  log) tail -n 20 "$LOG_FILE" 2>/dev/null || echo "(belum ada log)" ;;
  logf) tail -f "$LOG_FILE" 2>/dev/null || echo "(belum ada log)" ;;
  *)
    echo "Usage: $0 {start|stop|restart|status|log|logf}"
    exit 2
    ;;
esac
