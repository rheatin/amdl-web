#!/bin/sh
# Corrected wrapper-lite entrypoint.
#
# Upstream checks the account DB at
#   /app/rootfs/data/data/com.apple.android.music/files/mpl_db/kvs.sqlitedb
# but login (and the wrapper service itself) uses base-dir /data, which is
# chrooted to /app/rootfs/data; the real DB is:
#   /app/rootfs/data/mpl_db/kvs.sqlitedb
#
# The wrong check makes every restart run a fresh login and can ask Apple for
# a 2FA code again. Check the real location first, with the legacy path as a
# fallback for older data layouts.
set -e
TOKEN_DB_PATH="/app/rootfs/data/mpl_db/kvs.sqlitedb"
LEGACY_DB_PATH="/app/rootfs/data/data/com.apple.android.music/files/mpl_db/kvs.sqlitedb"
if [ ! -f "$TOKEN_DB_PATH" ] && [ -f "$LEGACY_DB_PATH" ]; then
  TOKEN_DB_PATH="$LEGACY_DB_PATH"
fi
if [ ! -d "/app/rootfs/data/data/com.apple.android.music/files" ]; then
  mkdir -p "/app/rootfs/data/data/com.apple.android.music/files"
fi
if [ "$(stat -c %U "/app/rootfs/data")" != "root" ] || [ "$(stat -c %G "/app/rootfs/data")" != "root" ]; then
  chown -R root:root "/app/rootfs/data"
fi
# Let the Android layer resolve through the container's DNS instead of a
# hardcoded public resolver.
mkdir -p /app/rootfs/etc
if [ -s /etc/resolv.conf ]; then
  cp /etc/resolv.conf /app/rootfs/etc/resolv.conf
fi
if [ ! -f "$TOKEN_DB_PATH" ]; then
  echo "Login required: account database not found."
  if [ -z "${USERNAME}" ] || [ -z "${PASSWORD}" ]; then
    echo "Error: USERNAME and PASSWORD environment variables must be set when account database is missing." >&2
    exit 1
  fi
  echo "Running login (place 2FA code into mounted data/2fa.txt if required)..."
  ./wrapper-lite-rootless \
    --login "${USERNAME}:${PASSWORD}" \
    --code-from-file \
    --base-dir /data \
    --host 0.0.0.0 \
    --port 12340 \
    "$@"
fi
exec ./wrapper-lite-rootless \
  --base-dir /data \
  --host 0.0.0.0 \
  --port 12340 \
  "$@"
