#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BUILD_DIR="$PROJECT_DIR/build"
MODULE_CACHE="$PROJECT_DIR/.build/swift-module-cache"
BINARY="$BUILD_DIR/reminders-helper"

mkdir -p "$BUILD_DIR" "$MODULE_CACHE"

swiftc \
  -module-cache-path "$MODULE_CACHE" \
  -Xlinker -sectcreate \
  -Xlinker __TEXT \
  -Xlinker __info_plist \
  -Xlinker "$SCRIPT_DIR/Info.plist" \
  "$SCRIPT_DIR/Sources/RemindersCLI.swift" \
  -o "$BINARY"

codesign --force --sign - "$BINARY" >/dev/null 2>&1 || true
chmod 755 "$BINARY"

echo "$BINARY"
