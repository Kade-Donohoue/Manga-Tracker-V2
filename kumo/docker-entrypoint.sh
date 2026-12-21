#!/bin/sh
# Starts Xvfb (unless DISPLAY is already set), then execs the command so it gets signals
# directly: Kumo's SIGTERM handler gives running jobs 30 s while Chrome's display stays up.
set -e
if [ -z "$DISPLAY" ]; then
  # A restarted container keeps /tmp, and Xvfb refuses to start over a stale lock
  rm -f /tmp/.X99-lock /tmp/.X11-unix/X99
  Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp >/dev/null &
  export DISPLAY=:99
  i=0
  while [ ! -e /tmp/.X11-unix/X99 ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
  [ -e /tmp/.X11-unix/X99 ] || echo "docker-entrypoint: Xvfb's display :99 didn't come up in 5 s" >&2
fi
exec "$@"
