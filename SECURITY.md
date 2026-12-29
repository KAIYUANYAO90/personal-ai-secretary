# Security & Privacy Policy

Personal AI Secretary is designed as a **local-first** system. Sensitive personal data stays on your Mac and is never intentionally committed to Git or exposed to the public internet.

## Built-in Security Controls

1. **Loopback-Only Review Workbench & CSRF / DNS-Rebinding Guard**
   - `/review` and `/api/review/*` accept only trusted local requests (`127.0.0.1` / `::1` / `localhost`), validating `Host`, `Origin`, and `Sec-Fetch-Site` headers.
   - Do **not** expose port `47321` to the public internet.
2. **Tiered Privacy Gate (`L0` / `L1` / `L2` / `L3`)**
   - **L0 Hard Circuit Breaker**: National ID numbers, bank cards paired with PIN/CVV/passwords (including multiline matches), API keys, and private keys are **blocked locally** and never sent to any cloud LLM.
   - **L1 Reversible Redaction**: Phone numbers, email addresses, bank card numbers, home addresses, and custom vault terms are replaced with reversible placeholders (`[PHONE_1]`, `[ADDR_1]`, etc.) before calling DeepSeek and restored locally after parsing.
   - **Local-Only Financial Aggregation**: Raw bank/Alipay/WeChat bill rows stay in local SQLite (`data/agent.sqlite`). Weekly AI reviews receive only aggregated category totals and merchant summaries.
3. **SSRF & Arbitrary File Read Protection**
   - Web Watchers resolve DNS first and block loopback/private/link-local targets (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `0.0.0.0`, `::1`, `fc00::/7`), manually re-validating every HTTP redirect hop (max 3) and capping response bodies at 2 MB.
   - Screenshot ingestion validates canonical paths (`realpath`) against an explicit allowlist and verifies image magic bytes (PNG/JPEG/GIF/WEBP/HEIC).
4. **Secret File Permissions**
   - `config/` and `data/` are created with `chmod 700`.
   - `config/local.json` and `data/privacy_vault.json` are written with `chmod 600`.
   - `.gitignore` excludes `config/`, `data/`, `.env*`, `*.sqlite*`, and `build/`.

## Before Opening an Issue or PR

- Never attach `config/local.json`, `data/agent.sqlite`, `data/privacy_vault.json`, or raw server logs containing personal bills/screenshots.
- Run `npm test` to verify all security regression tests (`test/security-and-fixes.test.mjs`) pass.
