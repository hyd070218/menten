/**
 * 资源定位与二进制读取。
 *   普通构建：按相对路径取用，兼容子路径部署。
 *   单文件离线版：资源以 data URI 内嵌在 window.__GT 中。
 *   受限托管：有的平台不提供 .glb/.bin，此时改取同名 .json（内容为 Base64）。页面设 window.__GT_B64 可直接走这条路。
 */
const g = globalThis as { __GT?: Record<string, string>; __GT_B64?: boolean };
export const asset = (p: string): string => g.__GT?.[p] ?? new URL(p, document.baseURI).href;
export const hasAsset = (p: string): boolean => !g.__GT || p in g.__GT;

async function read(r: Response, total: number, on?: (f: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  if (!r.body || !on) return new Uint8Array(await r.arrayBuffer());
  const rd = r.body.getReader(), parts: Uint8Array[] = []; let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; on(Math.min(n / total, 1)); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
export function decodeBase64(s: string): Uint8Array<ArrayBuffer> { const f = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> }).fromBase64; if (f) return f.call(Uint8Array, s); const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
/** 读取二进制资源；size 为预估字节数，仅用于进度显示。 */
export async function fetchBinary(p: string, size = 1, on?: (f: number) => void): Promise<ArrayBuffer> {
  let why = ''; if (!g.__GT_B64) { try { const r = await fetch(asset(p)); if (r.ok) return (await read(r, size, on)).buffer; why = `HTTP ${r.status}`; } catch (e) { why = String(e); } if (g.__GT) throw new Error(`${p}: ${why}`); }
  const r = await fetch(asset(p + '.json')); if (!r.ok) throw new Error(`${p}: ${why || `HTTP ${r.status}`}`); const t = new TextDecoder().decode(await read(r, size * 4 / 3, on)); return decodeBase64((JSON.parse(t) as { base64: string }).base64).buffer;
}
