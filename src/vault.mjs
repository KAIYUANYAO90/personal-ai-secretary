import fs from "node:fs";
import path from "node:path";

const DEFAULT_VAULT = {
  version: 1,
  updated_at: null,
  addresses: [],
  bank_hints: [],
  identities: [],
  custom: [],
};

function cleanTerms(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of list) {
    const term = String(raw ?? "").trim();
    if (term.length < 2 || term.length > 120) continue;
    if (seen.has(term)) continue;
    seen.add(term);
    result.push(term);
  }
  return result;
}

export class PrivateVault {
  constructor(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dataDir, 0o700);
    this.path = path.join(dataDir, "privacy_vault.json");
    if (!fs.existsSync(this.path)) {
      this.save(DEFAULT_VAULT);
    }
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.path, "utf8"));
      return {
        version: 1,
        updated_at: parsed.updated_at ?? null,
        addresses: cleanTerms(parsed.addresses),
        bank_hints: cleanTerms(parsed.bank_hints),
        identities: cleanTerms(parsed.identities),
        custom: cleanTerms(parsed.custom),
      };
    } catch {
      return { ...DEFAULT_VAULT };
    }
  }

  save(input) {
    const next = {
      version: 1,
      updated_at: new Date().toISOString(),
      addresses: cleanTerms(input.addresses),
      bank_hints: cleanTerms(input.bank_hints),
      identities: cleanTerms(input.identities),
      custom: cleanTerms(input.custom),
    };
    const tmp = `${this.path}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.path);
    fs.chmodSync(this.path, 0o600);
    return next;
  }

  stats() {
    const data = this.load();
    return {
      addresses: data.addresses.length,
      bank_hints: data.bank_hints.length,
      identities: data.identities.length,
      custom: data.custom.length,
      total:
        data.addresses.length +
        data.bank_hints.length +
        data.identities.length +
        data.custom.length,
    };
  }
}
