/** 资源定位。单文件离线版把资源以 data URI 内嵌在 window.__GT 中；普通构建按相对路径取用（兼容子路径部署）。 */
const embedded = (globalThis as { __GT?: Record<string, string> }).__GT;
export const asset = (p: string): string => embedded?.[p] ?? new URL(p, document.baseURI).href;
export const hasAsset = (p: string): boolean => !embedded || p in embedded;
