#!/usr/bin/env bash
set -euo pipefail

# Personal AI Secretary — macOS One-Command Installer
# Zero npm dependencies. Builds native Swift helpers, generates local config, and optionally starts the LaunchAgent.

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR"

NO_LAUNCH_AGENT=0
NO_OPEN=0
for arg in "$@"; do
  case "$arg" in
    --no-launch-agent) NO_LAUNCH_AGENT=1 ;;
    --no-open) NO_OPEN=1 ;;
    -h|--help)
      echo "Usage: ./install.sh [--no-launch-agent] [--no-open]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "==> Checking prerequisites (macOS, Node >= 24, swiftc)..."
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: Personal AI Secretary requires macOS (Apple Vision, EventKit, Reminders)." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 24 is required. Install via Homebrew: brew install node" >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [[ "$NODE_MAJOR" -lt 24 ]]; then
  echo "Error: Node.js >= 24 is required (found $(node -v)). Uses built-in node:sqlite." >&2
  exit 1
fi

if ! command -v swiftc >/dev/null 2>&1; then
  echo "Error: Xcode Command Line Tools (swiftc) not found. Run: xcode-select --install" >&2
  exit 1
fi

echo "==> Building native macOS helpers (Reminders, Calendar, Vision OCR)..."
npm run build:all

echo "==> Initializing local configuration (chmod 600, never prints token)..."
npm run init

echo "==> Running unit & security test suite..."
npm test

if [[ "$NO_LAUNCH_AGENT" -eq 0 ]]; then
  echo "==> Installing macOS LaunchAgent (auto-start on login)..."
  npm run launch-agent:install
  sleep 1
  echo ""
  echo "Done! Local workbench is running at:"
  echo "  http://127.0.0.1:47321/review"
  echo ""
  echo "Next steps:"
  echo "  1. Open http://127.0.0.1:47321/review -> Settings -> enter your DeepSeek API key."
  echo "  2. Grant macOS Reminders / Calendar permissions when prompted."
  echo "  3. Optional: connect WeChat via Hermes MCP (see docs/hermes-wechat-guide.md)."
  if [[ "$NO_OPEN" -eq 0 ]]; then
    open "http://127.0.0.1:47321/review" >/dev/null 2>&1 || true
  fi
else
  echo ""
  echo "Build & init complete (LaunchAgent skipped)."
  echo "Run 'npm start' to launch the gateway at http://127.0.0.1:47321/review"
fi
