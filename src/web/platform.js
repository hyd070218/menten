async function jsonRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || payload.message || `请求失败（HTTP ${response.status}）`);
  return payload;
}

const EXPORT_HANDLE_KEY = "exportDirectoryHandle";
let cachedExportHandle = null;

function openPreferenceDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("MicrosoftVoiceStudioPreferences", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("handles")) db.createObjectStore("handles");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("无法打开本地设置数据库"));
  });
}

async function dbGet(key) {
  const db = await openPreferenceDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readonly");
      const request = tx.objectStore("handles").get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

async function dbSet(key, value) {
  const db = await openPreferenceDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readwrite");
      tx.objectStore("handles").put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}

async function dbDelete(key) {
  const db = await openPreferenceDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readwrite");
      tx.objectStore("handles").delete(key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}

async function ensureExportHandle({ requestPermission = false } = {}) {
  const handle = cachedExportHandle || await dbGet(EXPORT_HANDLE_KEY).catch(() => null);
  if (!handle) return null;
  cachedExportHandle = handle;
  if (typeof handle.queryPermission === "function") {
    let permission = await handle.queryPermission({ mode: "readwrite" });
    if (permission !== "granted" && requestPermission && typeof handle.requestPermission === "function") permission = await handle.requestPermission({ mode: "readwrite" });
    if (permission !== "granted") return null;
  }
  return handle;
}


async function uniqueFileName(directoryHandle, filename) {
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : "";
  for (let index = 1; index < 10000; index += 1) {
    const candidate = index === 1 ? filename : `${stem} (${index})${ext}`;
    try {
      await directoryHandle.getFileHandle(candidate);
    } catch (error) {
      if (error?.name === "NotFoundError") return candidate;
      throw error;
    }
  }
  return `${stem}-${Date.now()}${ext}`;
}

export async function detectPlatformClient() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const info = await jsonRequest("/api/info", { signal: controller.signal });
    if (!String(info.platform || "").startsWith("windows")) throw new Error("当前版本仅支持 Windows");
    return new DesktopClient(info);
  } finally { clearTimeout(timer); }
}

class DesktopClient {
  constructor(info) { this.kind = "windows"; this.info = info; }
  async getVoices() { return jsonRequest("/api/voices", { method: "POST", body: "{}" }); }

  async preview(project, segment, voice, signal) {
    const response = await fetch("/api/preview", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: project.settings, segment, voice }), signal,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `试听失败（HTTP ${response.status}）`);
    }
    return response.blob();
  }

  async startRender(project, voices, purpose = "export") {
    return jsonRequest("/api/jobs", { method: "POST", body: JSON.stringify({ project, voices, purpose }) });
  }
  async getJob(jobId) { return jsonRequest(`/api/jobs/${encodeURIComponent(jobId)}`); }
  async cancelJob(jobId) { return jsonRequest(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST", body: "{}" }); }
  async getJobAudio(jobId) {
    const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/audio`);
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error || "无法读取预览音频"); }
    return response.blob();
  }
  async downloadJob(jobId) {
    const anchor = document.createElement("a"); anchor.href = `/api/jobs/${encodeURIComponent(jobId)}/download`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    return { method: "download" };
  }

  supportsDirectoryPicker() { return typeof window.showDirectoryPicker === "function" && typeof indexedDB !== "undefined"; }
  async chooseExportDirectory() {
    if (!this.supportsDirectoryPicker()) throw new Error("当前系统的 WebView2 版本不支持目录选择，将继续使用保存下载方式");
    const handle = await window.showDirectoryPicker({ id: "mvs-export", mode: "readwrite" });
    if (!handle) throw new Error("未选择导出目录");
    cachedExportHandle = handle;
    let persistent = true;
    try { await dbSet(EXPORT_HANDLE_KEY, handle); } catch { persistent = false; }
    return { name: handle.name, supported: true, persistent };
  }
  async getExportDirectoryInfo() {
    if (!this.supportsDirectoryPicker()) return { supported: false, name: "浏览器保存下载", permission: "unsupported", hasHandle: false };
    const handle = cachedExportHandle || await dbGet(EXPORT_HANDLE_KEY).catch(() => null);
    if (!handle) return { supported: true, name: "未选择，将弹出保存下载", permission: "prompt", hasHandle: false };
    cachedExportHandle = handle;
    let permission = "granted";
    if (typeof handle.queryPermission === "function") permission = await handle.queryPermission({ mode: "readwrite" });
    return { supported: true, name: handle.name, permission, hasHandle: true };
  }
  async forgetExportDirectory() {
    cachedExportHandle = null;
    await dbDelete(EXPORT_HANDLE_KEY).catch(() => {});
    return { cleared: true };
  }
  async saveJobToExportDirectory(jobId, filename) {
    const handle = await ensureExportHandle({ requestPermission: true });
    if (!handle) return this.downloadJob(jobId);
    const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/audio`);
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error || "无法读取导出音频"); }
    const blob = await response.blob();
    const finalName = await uniqueFileName(handle, filename);
    const fileHandle = await handle.getFileHandle(finalName, { create: true });
    const writable = await fileHandle.createWritable();
    try { await writable.write(blob); }
    finally { await writable.close(); }
    return { method: "directory", directoryName: handle.name, filename: finalName };
  }

  async uploadMedia(file, category = "music") {
    const response = await fetch(`/api/media?category=${encodeURIComponent(category)}`, {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
      body: file,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `导入音频失败（HTTP ${response.status}）`);
    return payload;
  }
  async listMedia(category = "all") { return jsonRequest(`/api/media?category=${encodeURIComponent(category)}`); }
  async deleteMedia(mediaId) { return jsonRequest(`/api/media/${encodeURIComponent(mediaId)}`, { method: "DELETE" }); }
  mediaUrl(mediaId) { return `/api/media/${encodeURIComponent(mediaId)}`; }

  async extractDocument(file) {
    const response = await fetch("/api/documents/extract", {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
      body: file,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `文档解析失败（HTTP ${response.status}）`);
    return payload;
  }

  async loadWorkspace() { return jsonRequest("/api/workspace"); }
  async saveWorkspace(workspace) { return jsonRequest("/api/workspace", { method: "PUT", body: JSON.stringify(workspace) }); }
}

export async function saveBytes(bytes, filename, mime) {
  const blob = new Blob([bytes], { type: mime }); const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename;
  document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
