#!/usr/bin/env bash
set -euo pipefail

# Personal AI Secretary — Uninstaller
# Stops and removes the macOS LaunchAgent. Your local data/ and config/ directories are kept by default.

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR"

PURGE_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --clean-build) PURGE_BUILD=1 ;;
    -h|--help)
      echo "Usage: ./uninstall.sh [--clean-build]"
      echo "Note: config/ and data/ are preserved by default so you never lose local notes or ledger records."
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "==> Removing macOS LaunchAgent..."
npm run launch-agent:uninstall

if [[ "$PURGE_BUILD" -eq 1 ]]; then
  echo "==> Cleaning compiled Swift helpers..."
  rm -rf "$PROJECT_DIR/build" "$PROJECT_DIR/.build"
fi

echo "Uninstalled. Local config/ and data/ were preserved."
echo "If you want to permanently delete all local data and secrets, run:"
echo "  rm -rf \"$PROJECT_DIR/config\" \"$PROJECT_DIR/data\""
