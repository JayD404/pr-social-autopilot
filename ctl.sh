#!/usr/bin/env bash
# Controller for PR.SOCIAL runners (start/stop/restart/status/log).
# Usage: ./ctl.sh {start|stop|restart|status|log|logf} [account|all]
# Accounts: jigs (default profile-prsocial), jokowis (profile-akun3)
# Tanpa nama akun = semua akun (kecuali log/logf).
set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
# Saat script disalin ke /usr/local/bin/prs, arahkan ke folder proyek di HOME.
if [ ! -f "$DIR/runner.js" ] && [ -f "$HOME/pr-social-autopilot/runner.js" ]; then
  DIR="$HOME/pr-social-autopilot"
fi
cd "$DIR" || exit 1

LOG_FILE="$DIR/runner.log"
ACCOUNTS=(jigs jokowis)

pattern_for() {
  case "$1" in
    jigs) echo '^node runner\.js( --state state-prsocial\.json)?$' ;;
    jokowis) echo '^node runner\.js --profile profile-akun3( --state state-jokowis\.json)?$' ;;
    *) return 1 ;;
  esac
}

profile_for() {
  case "$1" in
    jigs) echo 'profile-prsocial' ;;
    jokowis) echo 'profile-akun3' ;;
  esac
}

nohup_for() {
  case "$1" in
    jigs) echo 'runner.nohup.log' ;;
    *) echo "runner-$1.nohup.log" ;;
  esac
}

pids_for() {
  pgrep -f "$(pattern_for "$1")" 2>/dev/null || true
}

status_account() {
  local acct="$1" p
  p="$(pids_for "$acct")"
  if [ -z "$p" ]; then
    echo "$acct: TIDAK JALAN"
  else
    echo "$acct: JALAN (PID: $(echo "$p" | tr '\n' ' '))"
  fi
}

cleanup_locks() {
  local prof
  prof="$(profile_for "$1")"
  rm -f "$prof/lockfile" "$prof/SingletonLock" "$prof/SingletonSocket" 2>/dev/null || true
}

start_account() {
  local acct="$1" p prof logf
  local args=(runner.js)
  local nohup_file
  p="$(pids_for "$acct")"
  if [ -n "$p" ]; then
    echo "$acct sudah jalan (PID: $(echo "$p" | tr '\n' ' ')), tidak dijalankan lagi."
    return 0
  fi
  cleanup_locks "$acct"
  case "$acct" in
    jigs)
      [ -f state-prsocial.json ] && args+=(--state state-prsocial.json)
      ;;
    jokowis)
      args+=(--profile profile-akun3)
      [ -f state-jokowis.json ] && args+=(--state state-jokowis.json)
      ;;
  esac
  nohup_file="$(nohup_for "$acct")"
  setsid nohup node "${args[@]}" >> "$nohup_file" 2>&1 < /dev/null &
  sleep 3
  p="$(pids_for "$acct")"
  if [ -n "$p" ]; then
    echo "$acct dijalankan (PID: $(echo "$p" | tr '\n' ' '))."
  else
    echo "$acct gagal start. Cek $nohup_file:"
    tail -n 10 "$nohup_file" 2>/dev/null || true
    return 1
  fi
}

stop_account() {
  local acct="$1" p i pat
  pat="$(pattern_for "$acct")"
  p="$(pids_for "$acct")"
  if [ -z "$p" ]; then
    cleanup_locks "$acct"
    echo "$acct: STOPPED (memang tidak jalan)"
    return 0
  fi
  pkill -TERM -f "$pat" 2>/dev/null || true
  for i in 1 2 3 4 5 6; do
    sleep 1
    [ -z "$(pids_for "$acct")" ] && break
  done
  p="$(pids_for "$acct")"
  if [ -n "$p" ]; then
    pkill -KILL -f "$pat" 2>/dev/null || true
    sleep 1
  fi
  cleanup_locks "$acct"
  if [ -z "$(pids_for "$acct")" ]; then
    echo "$acct: STOPPED"
  else
    echo "$acct masih ada proses: $(pids_for "$acct" | tr '\n' ' ')"
    return 1
  fi
}

targets_for() {
  local arg="${1:-all}"
  if [ "$arg" = "all" ]; then
    printf '%s\n' "${ACCOUNTS[@]}"
  else
    case "$arg" in
      jigs|jokowis) echo "$arg" ;;
      *) echo "Akun tidak dikenal: $arg (pakai: jigs|jokowis|all)" >&2; return 1 ;;
    esac
  fi
}

do_status() {
  local acct
  for acct in "${ACCOUNTS[@]}"; do
    status_account "$acct"
  done
  echo "--- log terakhir ---"
  tail -n 3 "$LOG_FILE" 2>/dev/null || true
}

do_start() {
  local acct rc=0
  while IFS= read -r acct; do
    start_account "$acct" || rc=1
  done < <(targets_for "${1:-all}")
  tail -n 5 "$LOG_FILE" 2>/dev/null || true
  return "$rc"
}

do_stop() {
  local acct rc=0
  while IFS= read -r acct; do
    stop_account "$acct" || rc=1
  done < <(targets_for "${1:-all}")
  return "$rc"
}

do_restart() {
  local arg="${1:-all}"
  do_stop "$arg"
  do_start "$arg"
}

case "${1:-status}" in
  start) do_start "${2:-all}" ;;
  stop) do_stop "${2:-all}" ;;
  restart) do_restart "${2:-all}" ;;
  status) do_status ;;
  log) tail -n 20 "$LOG_FILE" 2>/dev/null || echo "(belum ada log)" ;;
  logf) tail -f "$LOG_FILE" 2>/dev/null || echo "(belum ada log)" ;;
  *)
    echo "Usage: $0 {start|stop|restart|status|log|logf} [jigs|jokowis|all]"
    exit 2
    ;;
esac
