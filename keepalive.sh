#!/usr/bin/env bash
# Light CPU tick every 5 minutes so Instabox does not treat this box as idle.
# Burns ~1 core for 3 seconds per cycle (~1% average on 4 vCPU).
while true; do
  end=$((SECONDS + 3))
  while [ "$SECONDS" -lt "$end" ]; do :; done
  sleep 300
done
