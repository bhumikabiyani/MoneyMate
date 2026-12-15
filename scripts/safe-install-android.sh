#!/usr/bin/env bash
# Installs a MoneyMate APK on ONE explicitly named device, only when it is safe.
#
#   scripts/safe-install-android.sh <apk> <device-serial> [--check-only|--fresh-only]
#
# Another app on some of our devices uses the same id (com.moneymate.app). Android
# only lets an APK replace an installed app signed with the same key, and the
# replacement inherits that app's data. This script refuses to install unless
#   - the APK's package is com.moneymate.app, and
#   - no app with that id is installed for any user, or the installed one is
#     signed with exactly the APK's certificate (i.e. it is a MoneyMate build).
# Use --fresh-only to refuse every existing installation, regardless of signer.
# To compare certificates it copies only the installed app's APK file to a temp
# folder (deleted afterwards); it never reads app data. It never uninstalls,
# clears data, downgrades (-d) or installs on more than the named device.
set -euo pipefail

PKG="com.moneymate.app"
APK="${1:-}"; SERIAL="${2:-}"; MODE="${3:-}"
[ -f "$APK" ] && [ -n "$SERIAL" ] || { echo "usage: $0 <apk> <device-serial> [--check-only|--fresh-only]"; exit 64; }
case "$MODE" in
  ""|--check-only|--fresh-only) ;;
  *) echo "usage: $0 <apk> <device-serial> [--check-only|--fresh-only]"; exit 64 ;;
esac

SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BT="$(ls -d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1)"
APKSIGNER="$BT/apksigner"; AAPT2="$BT/aapt2"
[ -x "$APKSIGNER" ] && [ -x "$AAPT2" ] || { echo "REFUSED: apksigner/aapt2 not found in $SDK/build-tools"; exit 2; }

[ "$(adb -s "$SERIAL" get-state 2>/dev/null)" = "device" ] || { echo "REFUSED: device $SERIAL is not connected"; exit 2; }

apk_pkg="$("$AAPT2" dump badging "$APK" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")"
[ "$apk_pkg" = "$PKG" ] || { echo "REFUSED: APK package is '$apk_pkg', expected $PKG"; exit 3; }

cert_of() { "$APKSIGNER" verify --print-certs "$1" 2>/dev/null | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | head -1; }
apk_cert="$(cert_of "$APK")"
[ -n "$apk_cert" ] || { echo "REFUSED: could not read the APK's signing certificate"; exit 3; }
echo "APK: $PKG, signer SHA-256 $apk_cert"

if ! package_dump="$(adb -s "$SERIAL" shell dumpsys package "$PKG" 2>/dev/null)"; then
  echo "REFUSED: Android's package check failed"
  exit 3
fi
package_dump="${package_dump//$'\r'/}"
if grep -Fq "Package [$PKG]" <<< "$package_dump"; then
  installed="yes"
elif [ "$package_dump" = "Unable to find package: $PKG" ]; then
  installed="no"
elif grep -Eq "^[[:space:]]*Unable to find package: ${PKG//./\\.}\$" <<< "$package_dump" \
  && listed="$(adb -s "$SERIAL" shell pm list packages -u --user all 2>/dev/null)" \
  && [ -n "$listed" ] \
  && ! grep -Fxq "package:$PKG" <<< "${listed//$'\r'/}"; then
  # Some vendor builds (e.g. Samsung Android 12) print other sections around
  # the "Unable to find package" line. Absent only if no package block exists
  # (checked above) AND it is not listed for any user, including apps
  # uninstalled with their data kept (-u).
  installed="no"
else
  echo "REFUSED: could not determine whether $PKG is present"
  exit 3
fi

if [ "$installed" = "yes" ]; then
  if [ "$MODE" = "--fresh-only" ]; then
    echo "REFUSED: $PKG already exists on this device"
    exit 4
  fi
  path="$(adb -s "$SERIAL" shell pm path "$PKG" 2>/dev/null | sed -n 's/^package://p' | grep 'base.apk' | head -1 | tr -d '\r')"
  [ -n "$path" ] || { echo "REFUSED: $PKG is installed for another user/profile on $SERIAL; not touching it"; exit 3; }
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  adb -s "$SERIAL" pull "$path" "$tmp/installed.apk" >/dev/null
  installed_cert="$(cert_of "$tmp/installed.apk")"
  rm -rf "$tmp"
  if [ "$installed_cert" != "$apk_cert" ]; then
    echo "REFUSED: $SERIAL already has a different app with id $PKG (signer ${installed_cert:-unknown}). Not installing, not uninstalling, not clearing anything."
    exit 4
  fi
  echo "OK: the installed $PKG on $SERIAL is a MoneyMate build signed with the same key"
else
  echo "OK: no app with id $PKG on $SERIAL"
fi

if [ "$MODE" = "--check-only" ]; then echo "check only: nothing installed"; exit 0; fi
if [ "$installed" = "yes" ]; then
  adb -s "$SERIAL" install -r "$APK"
else
  # Android defaults to replacement even without -r. Explicitly forbid it.
  adb -s "$SERIAL" install -R "$APK"
fi
