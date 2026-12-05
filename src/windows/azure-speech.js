import { buildAzureSsml, normalizeVoice } from "../shared/ssml.js";

export function azureSpeech(region, key, request = fetch) {
  region = String(region || "").trim().toLowerCase();
  if (!region && !key) return null;
  async function call(path, options = {}) {
    if (!/^[a-z][a-z0-9]{1,31}$/.test(region) || !key?.trim()) throw new Error("Azure Speech 需要有效的区域代码与资源密钥");
    const response = await request("https://" + region + ".tts.speech.microsoft.com" + path, {
      ...options, redirect: "error", signal: AbortSignal.timeout(45000),
      headers: { ...options.headers, "Ocp-Apim-Subscription-Key": key.trim() }
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Azure Speech 返回 HTTP " + response.status + (response.status === 401 || response.status === 403 ? "，请检查 Speech 资源的密钥、区域及访问权限。" : "。"));
    }
    return response;
  }
  return {
    cacheScope: "azure:" + region,
    async voices() {
      const result = await call("/cognitiveservices/voices/list");
      const voices = (await result.json()).map(normalizeVoice).filter(v => v.shortName && v.locale);
      if (!voices.length) throw new Error("Azure Speech 未返回可用角色");
      return { voices, source: "azure" };
    },
    async audio(segment, voice, format) {
      const response = await call("/cognitiveservices/v1", {
        method: "POST", headers: { "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": format },
        body: buildAzureSsml(segment, voice)
      });
      return Buffer.from(await response.arrayBuffer());
    }
  };
}
