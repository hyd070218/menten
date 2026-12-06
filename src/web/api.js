export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code || ""; }
}

async function request(method, url, body, { signal, headers = {}, raw = false } = {}) {
  const init = { method, signal, headers: { ...headers } };
  if (body !== undefined) {
    if (raw) init.body = body;
    else { init.body = JSON.stringify(body); init.headers["Content-Type"] = "application/json"; }
  }
  let response;
  try { response = await fetch(url, init); }
  catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError("无法连接本机服务，请重新启动声序", 0, "LOCAL_DOWN");
  }
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("json") ? await response.json().catch(() => ({})) : null;
  if (!response.ok) throw new ApiError(payload?.error || `请求失败（HTTP ${response.status}）`, response.status, payload?.code);
  return payload;
}

export const api = {
  info: () => request("GET", "/api/info"),
  voices: () => request("POST", "/api/voices", {}),
  status: () => request("GET", "/api/status"),
  reconnect: () => request("POST", "/api/online/reconnect", {}),
  warm: () => request("POST", "/api/warm", {}).catch(() => {}),
  workspace: () => request("GET", "/api/workspace"),
  saveWorkspace: (payload) => request("PUT", "/api/workspace", payload),
  clip: (payload, signal) => request("POST", "/api/clip", payload, { signal }),
  startJob: (payload) => request("POST", "/api/jobs", payload),
  job: (id) => request("GET", `/api/jobs/${id}`),
  cancelJob: (id) => request("POST", `/api/jobs/${id}/cancel`, {}),
  fonts: (refresh = false) => request("GET", `/api/fonts${refresh ? "?refresh=1" : ""}`),
  media: (category) => request("GET", `/api/media?category=${encodeURIComponent(category)}`),
  deleteMedia: (id) => request("DELETE", `/api/media/${id}`),
  uploadMedia: (file, category) => request("POST", `/api/media?category=${encodeURIComponent(category)}`, file, {
    raw: true, headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
  }),
  extractDocument: (file) => request("POST", "/api/documents/extract", file, {
    raw: true, headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
  }),
  pickFolder: (initial) => request("POST", "/api/system/pick-folder", { initial }),
  reveal: (path) => request("POST", "/api/system/reveal", { path }),
  checkFolder: (path) => request("POST", "/api/system/check-folder", { path }),
  saveProjectAs: (payload) => request("POST", "/api/system/save-project", payload),
  openProjects: (payload = {}) => request("POST", "/api/system/open-project", payload),
};
