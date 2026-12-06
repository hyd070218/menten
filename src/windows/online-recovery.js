// Helpers that keep the free online voice usable when something between the app and the
// service changes: the network route (direct, a proxy, the Windows system proxy) and the Edge
// version the client presents. The service itself has a single public address; Azure Speech
// with the user's own key (Start-Azure.cmd) is the official alternative and needs none of this.
import https from "node:https";
import { execFile } from "node:child_process";
import { proxyAgent } from "./edge-engine.js";

const UPDATES_URL = "https://edgeupdates.microsoft.com/api/products";

/** Compare dotted versions numerically: -1, 0 or 1. */
export function compareVersions(a, b) {
  const left = String(a || "").split(".").map(Number);
  const right = String(b || "").split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = left[i] || 0, y = right[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/** The newest Stable Edge for Windows x64 in Microsoft's public update feed. */
export function pickStableVersion(products) {
  let best = "";
  for (const product of Array.isArray(products) ? products : []) {
    if (product?.Product !== "Stable") continue;
    for (const release of product.Releases || []) {
      if (release.Platform !== "Windows" || release.Architecture !== "x64") continue;
      const version = String(release.ProductVersion || "");
      if (/^\d{2,4}\.\d+\.\d+\.\d+$/.test(version) && compareVersions(version, best) > 0) best = version;
    }
  }
  return best;
}

export function latestEdgeVersion({ proxy, timeout = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.get(UPDATES_URL, { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" }, agent: proxyAgent(proxy), timeout }, (response) => {
      if (response.statusCode !== 200) { response.resume(); return reject(new Error(`版本信息返回 HTTP ${response.statusCode}`)); }
      const parts = [];
      let size = 0;
      response.on("data", (chunk) => { size += chunk.length; if (size > 8 * 1024 * 1024) request.destroy(new Error("版本信息过大")); else parts.push(chunk); });
      response.on("end", () => {
        try {
          const version = pickStableVersion(JSON.parse(Buffer.concat(parts).toString("utf8")));
          if (!version) throw new Error("版本信息里没有 Windows 版 Edge");
          resolve(version);
        } catch (error) { reject(error); }
      });
      response.on("error", reject);
    });
    request.on("timeout", () => request.destroy(new Error("获取版本信息超时")));
    request.on("error", reject);
  });
}

/**
 * The proxy set in Windows "代理服务器" settings, as a URL, or "".
 * Accepts "host:port", "http=host:port;https=host:port" and "socks=host:port" forms.
 */
export function parseProxyServer(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const entries = text.split(";").map((part) => part.trim()).filter(Boolean);
  const named = new Map();
  let plain = "";
  for (const entry of entries) {
    const match = /^(\w+)=(.+)$/.exec(entry);
    if (match) named.set(match[1].toLowerCase(), match[2].trim());
    else if (!plain) plain = entry;
  }
  let address = named.get("https") || named.get("http") || plain;
  let scheme = "http";
  if (!address && named.get("socks")) { address = named.get("socks"); scheme = "socks"; }
  if (!address) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) return address;
  if (!/^[\w.-]+(:\d{1,5})?$/.test(address)) return "";
  // A SOCKS-only setting cannot be used by the HTTPS proxy agent.
  return scheme === "socks" ? "" : `http://${address}`;
}

export function windowsSystemProxy() {
  if (process.platform !== "win32") return Promise.resolve("");
  return new Promise((resolve) => {
    execFile("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"], { windowsHide: true, timeout: 4000 }, (error, stdout) => {
      if (error) return resolve("");
      const value = (name) => new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.*)$`, "mi").exec(String(stdout))?.[1]?.trim() || "";
      if (!/^0x0*1$/i.test(value("ProxyEnable"))) return resolve("");
      resolve(parseProxyServer(value("ProxyServer")));
    });
  });
}

/** Network trouble (as opposed to the service refusing): worth trying another route. */
export function isNetworkError(error) {
  if (!error || error.status || error.cancelled) return false;
  if (error.connect) return true;
  // The second group are the bundled Python client's (aiohttp) connection errors.
  return /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|socket hang up|tunnel|ClientConnectorError|ClientProxyConnectionError|ClientConnectionError|ServerDisconnectedError|ClientOSError/i.test(`${error.code || ""} ${error.message || ""}`);
}

/** The routes to try, in order: the configured proxy, a direct connection, the Windows system proxy. */
export async function buildRoutes(configured) {
  const routes = [];
  if (configured) routes.push({ id: "proxy", label: "代理", proxy: configured });
  routes.push({ id: "direct", label: "直连", proxy: "" });
  const system = await windowsSystemProxy().catch(() => "");
  if (system && system !== configured) routes.push({ id: "system", label: "系统代理", proxy: system });
  return routes;
}
