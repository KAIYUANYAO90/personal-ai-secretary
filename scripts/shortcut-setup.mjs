import os from "node:os";
import { spawnSync } from "node:child_process";
import { loadConfig } from "../src/config.mjs";

const config = loadConfig();

function privateLanAddress() {
  const interfaces = os.networkInterfaces();
  for (const name of ["en0", "en1", "en2", "en3"]) {
    for (const address of interfaces[name] ?? []) {
      if (
        address.family === "IPv4" &&
        !address.internal &&
        (address.address.startsWith("192.168.") ||
          address.address.startsWith("10.") ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(address.address))
      ) {
        return address.address;
      }
    }
  }
  return null;
}

const copyToken = process.argv.includes("--copy-token");
if (copyToken) {
  const result = spawnSync("pbcopy", [], {
    input: config.token,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error("复制访问令牌到剪贴板失败。");
  }
}

const address = privateLanAddress();
const displayHost = address ?? "<这台 Mac 的局域网 IP>";
console.log("iPhone 快捷指令连接参数");
console.log(`URL: http://${displayHost}:${config.port}/v1/capture`);
console.log("Method: POST");
console.log("Header 1: Authorization");
console.log(
  copyToken
    ? "Header 1 值: Bearer <已复制到 macOS 剪贴板，不会显示>"
    : "Header 1 值: Bearer <运行本脚本时加 --copy-token，或查看 config/local.json>",
);
console.log("Header 2: Content-Type");
console.log("Header 2 值: text/plain");
console.log("请求体: 选择“文件”，再选择变量“截图文本”");
console.log("");
console.log("仅在同一 Wi-Fi 的 MVP 测试中使用。离开家庭网络前请改用 Tailscale 等私有网络。");
