import crypto from "node:crypto";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { loadConfig } from "../src/config.mjs";

const configPath = loadConfig().configPath;
const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
raw.token = crypto.randomBytes(32).toString("hex");
fs.writeFileSync(configPath, `${JSON.stringify(raw, null, 2)}\n`, {
  encoding: "utf8",
  mode: 0o600,
});
fs.chmodSync(configPath, 0o600);

if (process.argv.includes("--copy-token")) {
  const result = spawnSync("pbcopy", [], {
    input: raw.token,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error("复制新令牌到剪贴板失败。");
  }
}

console.log("访问令牌已轮换；旧令牌立即失效。");
console.log(
  process.argv.includes("--copy-token")
    ? "新令牌已复制到 macOS 剪贴板，未显示在日志中。"
    : "使用 --copy-token 可把新令牌直接复制到剪贴板。",
);
