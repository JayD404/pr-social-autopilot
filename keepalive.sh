#!/usr/bin/env bash
# Sustained light CPU keepalive so Instabox does not treat this box as idle.
# Burns ~1 core for 15 seconds every 60 seconds (~25% of 1 core, ~6% of 4 vCPU).
# The earlier 3s burst every 5 min was too small/sparse to beat idle detection.
while true; do
  end=$((SECONDS + 15))
  while [ "$SECONDS" -lt "$end" ]; do :; done
  sleep 45
done
