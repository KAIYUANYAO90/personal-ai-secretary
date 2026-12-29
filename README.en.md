# Personal AI Secretary

> **Zero npm dependencies · Local-first L0/L1 Privacy Gate · Deep Apple macOS/iOS Integration · Optional WeChat MCP Secretary**

[中文 README](./README.md) · [Security & Privacy](./SECURITY.md) · [iPhone Offline Shortcuts](./docs/iphone-icloud-shortcut.md) · [WeChat Hermes MCP Guide](./docs/hermes-wechat-guide.md)

![Personal AI Secretary Architecture](./docs/architecture.svg)

---

## Overview

Most personal AI agents either require heavy container stacks with risky host-shell access, or send raw screenshots, financial statements, and private messages straight to cloud LLMs.

**Personal AI Secretary** is a lightweight, **local-first** AI secretary built for **macOS + iPhone**:

- **Capture on iPhone, review in 1 minute on Mac**: iOS Shortcuts drop screenshots into an iCloud Drive queue even while your Mac is asleep → Mac wakes up, runs offline Apple Vision OCR, passes text through a local L0/L1 privacy gate, and asks DeepSeek Flash (`deepseek-flash`) for structured triage → you confirm or correct once, and local Markdown memory learns your rules over time.
- **Time-aware Proactive Engine**: Reads Apple Calendar events alongside estimated task durations to calculate real **net free time vs. remaining workload**, nudging you before deadlines become impossible.
- **Local-First Finance Ledger**: Reconciles Alipay, WeChat Pay, and bank CSV/XLSX statements inside local SQLite (`node:sqlite`) with UTC-normalized cross-platform deduplication. Weekly AI reviews only ever see aggregated category totals.
- **Zero-Token Web Watchers & Read-Only Link Reader**: Monitors price drops, keywords, and page updates with zero LLM tokens (supporting native `fetch` plus optional [Scrapling](https://github.com/D4Vinci/Scrapling) TLS/headless browser engines), and optionally enriches public Bilibili/YouTube/GitHub/Reddit/V2EX links via [Agent Reach](https://github.com/Panniantong/Agent-Reach).
- **Optional WeChat Secretary via MCP**: Exposes **14 audited MCP tools** (`src/mcp-server.mjs`) to [Hermes Agent](https://github.com/NousResearch/hermes-agent) so you can check your day, add tasks/events/expenses, or say "Undo" from WeChat—without enabling host terminal or filesystem tools.

---

## Privacy Architecture

| Tier | Enforcement | Examples |
| :--- | :--- | :--- |
| **L0 Hard Block** | **Quarantined locally**; never sent to any cloud LLM | National IDs, bank cards paired with PIN/CVV (including multiline), API keys, private keys |
| **L1 Reversible Mask** | Replaced with placeholders (`[PHONE_1]`, `[ADDR_1]`) before LLM call and restored locally | Phone numbers, emails, home addresses, standalone card numbers, custom vault terms |
| **L2 Local Aggregation** | Raw rows remain in local SQLite (`chmod 600`); only totals are summarized | Alipay / WeChat Pay / bank CSV & XLSX bills |
| **L3 Guarded Web** | DNS SSRF check blocking loopback/private IPs, manual 3-hop redirect check, 2 MB cap | Web watchers and read-only public link previews |

See [SECURITY.md](./SECURITY.md) for details on loopback CSRF/DNS-rebinding protection and file permissions.

---

## Quick Start (macOS)

### Prerequisites
- **macOS** (Apple Silicon or Intel, for Apple Vision OCR, EventKit Calendar, and Reminders)
- **Node.js >= 24** (uses built-in `node:sqlite`; **0 npm dependencies**)
- **Xcode Command Line Tools** (`xcode-select --install`)
- A **DeepSeek API Key** (defaults to `deepseek-flash`)

### Install
```bash
git clone https://github.com/KAIYUANYAO90/personal-ai-secretary.git
cd personal-ai-secretary
./install.sh
```

`install.sh` automatically:
1. Compiles the 3 native macOS Swift helpers (`reminders-helper`, `calendar-helper`, `vision-ocr`);
2. Initializes `config/local.json` with a random 64-hex access token (`chmod 600`, never printed);
3. Runs the full 35-test unit and security suite;
4. Installs a macOS `LaunchAgent` and opens **`http://127.0.0.1:47321/review`**.

> Prefer manual startup? Run `./install.sh --no-launch-agent`, then `npm start`.

---

## Useful Commands

```bash
npm test                     # Run all 35 unit, privacy, finance & security tests
npm run smoke                # Verify local gateway health
npm run token:rotate         # Rotate shortcut bearer token
./uninstall.sh               # Remove LaunchAgent (keeps local config/ and data/)
```

---

## License

Released under the [MIT License](./LICENSE).
