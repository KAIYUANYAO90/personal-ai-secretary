import net from "node:net";

function isPrivateIPv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
    return false;
  }
  const [a, b] = parts;
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function isPrivateIPv6(address) {
  const normalized = address.toLowerCase().split("%")[0];
  if (normalized === "::1") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
  const firstGroup = normalized.split(":")[0];
  if (firstGroup.startsWith("fe8") || firstGroup.startsWith("fe9")) return true;
  if (firstGroup.startsWith("fea") || firstGroup.startsWith("feb")) return true;
  return false;
}

export function isLoopbackAddress(rawAddress) {
  let address = String(rawAddress ?? "");
  if (address.startsWith("::ffff:")) {
    address = address.slice(7);
  }
  if (address === "::1") return true;
  if (net.isIPv4(address)) {
    return address.startsWith("127.");
  }
  return false;
}

export function isPrivateOrLoopbackAddress(rawAddress) {
  let address = String(rawAddress ?? "");
  if (address.startsWith("::ffff:")) {
    address = address.slice(7);
  }
  if (address === "0.0.0.0" || address === "::") return true;
  if (net.isIPv4(address)) return isPrivateIPv4(address);
  if (net.isIPv6(address)) return isPrivateIPv6(address);
  return false;
}

export function isTrustedLocalReviewRequest(req, port) {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) {
    return { ok: false, reason: "审核工作台与隐私管理仅允许本机 127.0.0.1 访问。" };
  }
  const host = String(req.headers?.host ?? "").trim().toLowerCase();
  const allowedHosts = new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
    "127.0.0.1",
    "localhost",
    "[::1]",
  ]);
  if (host && !allowedHosts.has(host)) {
    return { ok: false, reason: "拒绝非本机 Host 头请求（防 DNS Rebinding）。" };
  }
  const fetchSite = String(req.headers?.["sec-fetch-site"] ?? "").trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return { ok: false, reason: "拒绝跨站请求访问本地工作台接口。" };
  }
  const origin = String(req.headers?.origin ?? "").trim().toLowerCase();
  if (origin) {
    const allowedOrigins = new Set([
      `http://127.0.0.1:${port}`,
      `http://localhost:${port}`,
      `http://[::1]:${port}`,
    ]);
    if (!allowedOrigins.has(origin)) {
      return { ok: false, reason: "拒绝跨源 Origin 请求访问本地工作台接口。" };
    }
  }
  return { ok: true };
}
