#!/bin/sh
# Removes the Tracely companion. Per-user data in ~/.tracely (clones, runs, logs) is kept; delete it yourself if you want.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo: sudo \"$0\""; exit 1; }
rm -f "/Library/Google/Chrome/NativeMessagingHosts/com.tracely.companion.json" \
      "/Library/Application Support/Chromium/NativeMessagingHosts/com.tracely.companion.json"
rm -rf "/Library/Application Support/Tracely"
pkgutil --forget com.tracely.companion >/dev/null 2>&1 || true
echo "Tracely companion removed. Your data in ~/.tracely was kept."
