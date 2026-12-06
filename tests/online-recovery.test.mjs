import test from "node:test";
import assert from "node:assert/strict";
import { compareVersions, pickStableVersion, parseProxyServer, isNetworkError } from "../src/windows/online-recovery.js";
import { setClientVersion, getClientVersion, BUILTIN_CLIENT_VERSION } from "../src/windows/edge-engine.js";

test("versions compare numerically", () => {
  assert.equal(compareVersions("158.0.4370.61", "143.0.3650.75"), 1);
  assert.equal(compareVersions("143.0.3650.75", "143.0.3650.75"), 0);
  assert.equal(compareVersions("143.0.3650.9", "143.0.3650.75"), -1);
});

test("the newest stable Windows x64 Edge is picked from the update feed", () => {
  const feed = [
    { Product: "Beta", Releases: [{ Platform: "Windows", Architecture: "x64", ProductVersion: "160.0.1.1" }] },
    { Product: "Stable", Releases: [
      { Platform: "Windows", Architecture: "x64", ProductVersion: "158.0.4370.45" },
      { Platform: "MacOS", Architecture: "universal", ProductVersion: "159.0.1.1" },
      { Platform: "Windows", Architecture: "arm64", ProductVersion: "159.0.0.1" },
      { Platform: "Windows", Architecture: "x64", ProductVersion: "158.0.4370.61" },
    ] },
  ];
  assert.equal(pickStableVersion(feed), "158.0.4370.61");
  assert.equal(pickStableVersion(null), "");
});

test("Windows proxy settings become proxy URLs", () => {
  assert.equal(parseProxyServer("127.0.0.1:7890"), "http://127.0.0.1:7890");
  assert.equal(parseProxyServer("http=127.0.0.1:8080;https=127.0.0.1:8443;ftp=x:21"), "http://127.0.0.1:8443");
  assert.equal(parseProxyServer("http=proxy.local:3128"), "http://proxy.local:3128");
  assert.equal(parseProxyServer("socks=127.0.0.1:1080"), "");
  assert.equal(parseProxyServer("http://127.0.0.1:7890"), "http://127.0.0.1:7890");
  assert.equal(parseProxyServer(""), "");
  assert.equal(parseProxyServer("bad value with spaces"), "");
});

test("connection failures, not refusals, count as network trouble", () => {
  assert.equal(isNetworkError(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9"), { code: "ECONNREFUSED" })), true);
  assert.equal(isNetworkError(Object.assign(new Error("whatever"), { connect: true })), true);
  assert.equal(isNetworkError(new Error("ClientProxyConnectionError")), true);
  assert.equal(isNetworkError(Object.assign(new Error("HTTP 403"), { status: 403, connect: true })), false);
  assert.equal(isNetworkError(Object.assign(new Error("任务已取消"), { cancelled: true })), false);
  assert.equal(isNetworkError(new Error("在线语音服务没有返回音频")), false);
});

test("the client version can move forward and back", () => {
  assert.equal(setClientVersion("not a version"), false);
  assert.equal(setClientVersion("158.0.4370.61"), true);
  assert.equal(getClientVersion(), "158.0.4370.61");
  setClientVersion(BUILTIN_CLIENT_VERSION);
  assert.equal(getClientVersion(), BUILTIN_CLIENT_VERSION);
});
