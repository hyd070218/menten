import { spawn } from "node:child_process";
import readline from "node:readline";
import crypto from "node:crypto";

// A long-lived helper process that answers JSON requests line by line.
// It is started on first use, restarted after a crash, and stopped when idle.
export class LineWorker {
  constructor({ name, command, args, env, idleMs = 10 * 60 * 1000, startTimeoutMs = 20000, log = () => {} }) {
    Object.assign(this, { name, command, args, env, idleMs, startTimeoutMs, log });
    this.child = null;
    this.ready = null;
    this.pending = new Map();
    this.idleTimer = null;
  }

  start() {
    if (this.ready) return this.ready;
    const child = spawn(this.command, this.args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...this.env } });
    this.child = child;
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-2000); });
    child.stdin.on("error", () => {});
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error(`${this.name} 启动超时`)); this.stop(); }, this.startTimeoutMs);
      const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      lines.on("line", (line) => {
        let message;
        try { message = JSON.parse(line); } catch { return; }
        if (message.ready) { clearTimeout(timer); resolve(message); return; }
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        message.ok ? entry.resolve(message) : entry.reject(new Error(message.error || `${this.name} 失败`));
        this.touch();
      });
      child.on("error", (error) => { clearTimeout(timer); reject(error); });
      child.on("close", (code) => {
        clearTimeout(timer);
        const detail = stderr.trim().split(/\r?\n/).slice(-3).join(" ");
        const error = new Error(`${this.name} 已退出（${code}）${detail ? "：" + detail : ""}`);
        reject(error);
        for (const entry of this.pending.values()) entry.reject(error);
        this.pending.clear();
        if (this.child === child) { this.child = null; this.ready = null; }
        if (code) this.log(`${this.name.toUpperCase()}_EXIT code=${code} ${detail}`);
      });
    });
    this.ready.catch(() => {});
    return this.ready;
  }

  touch() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (!this.pending.size) this.stop(); }, this.idleMs);
    this.idleTimer.unref?.();
  }

  async request(payload, { signal, timeoutMs = 120000 } = {}) {
    await this.start();
    const id = crypto.randomBytes(8).toString("hex");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${this.name} 响应超时`)); }, timeoutMs);
      const done = (fn) => (value) => { clearTimeout(timer); signal?.removeEventListener("abort", abort); fn(value); };
      const abort = () => { this.pending.delete(id); done(reject)(Object.assign(new Error("任务已取消"), { cancelled: true })); };
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) });
      this.touch();
      this.child.stdin.write(JSON.stringify({ ...payload, id }) + "\n");
    });
  }

  stop() {
    const child = this.child;
    this.child = null;
    this.ready = null;
    clearTimeout(this.idleTimer);
    if (child) try { child.stdin.end(); child.kill(); } catch { /* already gone */ }
  }
}
