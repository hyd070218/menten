import * as THREE from 'three';
import type { App } from '../core/app';
import { Lines } from '../scene/overlay';
import { store } from '../core/state';
/** 分解控制器：0~1 连续可逆；四层依次展开。辅助线自零件现位连回装配原位。 */
export const LAYERS = ['支承分离', '三仪抽出', '诸环展开', '枢销显露'];
export class ExplodeCtl {
  dir = 0; speed = .085; target: number | null = null; localTarget: Record<string, number> = { support: 0, liuhe: 0, sanchen: 0, siyou: 0 }; guides = true; lines = new Lines(90, { width: 1, dash: .05, hidden: .18, opacity: .6 }); private geoDirty = true; onLayer: ((n: number, d: number) => void) | null = null; private layer = 0; private rest = new Map<string, THREE.Vector3>(); private v = -1;
  constructor(private app: App) { app.overlay.add(this.lines); this.lines.visible = false; }
  play(d: 1 | -1) { this.target = null; this.dir = d; } pause() { this.dir = 0; this.target = null; }
  to(v: number) { this.dir = 0; this.target = THREE.MathUtils.clamp(v, 0, 1); } set(v: number) { this.dir = 0; this.target = null; this.app.ins.explode = THREE.MathUtils.clamp(v, 0, 1); this.sync(); }
  local(k: string, on: boolean) { this.localTarget[k] = on ? 1 : 0; } assemble() { this.to(0); for (const k in this.localTarget) this.localTarget[k] = 0; }
  get active() { return this.dir !== 0 || this.target !== null; }
  private sync() { this.app.ins.apply(); this.app.env.key.shadow.needsUpdate = true; this.geoDirty = true; store.set('explode', this.app.ins.explode); const l = Math.min(4, Math.ceil(this.app.ins.explode * 4 - .02)); if (l !== this.layer) { this.onLayer?.(Math.max(l, this.layer), l - this.layer); this.layer = l; } }
  update(dt: number) {
    const i = this.app.ins; let ch = false; if (this.dir) { i.explode += this.dir * this.speed * dt; if (i.explode >= 1 || i.explode <= 0) { i.explode = THREE.MathUtils.clamp(i.explode, 0, 1); this.dir = 0; } ch = true; } else if (this.target !== null) { const d = this.target - i.explode, m = dt * .42; if (Math.abs(d) <= m) { i.explode = this.target; this.target = null; } else i.explode += Math.sign(d) * m; ch = true; }
    for (const k in this.localTarget) { const d = this.localTarget[k] - i.local[k]; if (d) { const m = dt * .55; i.local[k] = Math.abs(d) <= m ? this.localTarget[k] : i.local[k] + Math.sign(d) * m; ch = true; } } if (ch) this.sync();
    const show = this.guides && i.exploded; if (this.lines.visible !== show) { this.lines.visible = show; this.geoDirty = true; } if (show && (this.geoDirty || this.app.ins.mech.moving)) { this.draw(); this.geoDirty = false; } return ch;
  }
  /** 装配原位 = 分解量归零时的零件中心（在同一关节姿态下）。 */
  private draw() {
    const i = this.app.ins, C = new THREE.Color(0xC2A46D); if (this.v !== i.version) { this.rest.clear(); this.v = i.version; } const e = i.explode, lo = { ...i.local }; const now = i.nodes.map(n => this.center(n)); i.explode = 0; for (const k in i.local) i.local[k] = 0; i.apply(); const home = i.nodes.map(n => this.center(n)); i.explode = e; Object.assign(i.local, lo); i.apply(); this.lines.clearLines(); i.nodes.forEach((n, k) => { if (!n.obj.visible || /scroll|spout|relief|dragonhead|mountain|foot/.test(n.def.id)) return; if (now[k].distanceTo(home[k]) > .02) this.lines.seg(home[k], now[k], C, .8); }); this.lines.commit();
  }
  private center(n: { mesh: THREE.Mesh; def: { id: string; mesh: string } }) { let c = this.rest.get(n.def.mesh); if (!c) { c = new THREE.Vector3(); n.mesh.geometry?.boundingBox?.getCenter(c); this.rest.set(n.def.mesh, c); } return c.clone().applyMatrix4(n.mesh.matrixWorld); }
}
/** 剖切控制器。 */
export class SectionCtl {
  axis: 'x' | 'y' | 'z' | 'free' = 'x'; pos = 0; flip = false; yaw = 45; pitch = 0; onlySel = false; on = false; frame = new Lines(8, { width: 1.4, hidden: .4 }); private box = new THREE.Box3();
  constructor(private app: App, private clip: { value: THREE.Vector4 }) { app.overlay.add(this.frame); this.frame.visible = false; }
  normal() { const n = new THREE.Vector3(); if (this.axis === 'x') n.set(1, 0, 0); else if (this.axis === 'y') n.set(0, 1, 0); else if (this.axis === 'z') n.set(0, 0, 1); else { const a = this.yaw * Math.PI / 180, b = this.pitch * Math.PI / 180; n.set(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)); } return n; }
  /** pos ∈ [-1,1]：剖切面在（所选零件或整机）包围范围内的位置。 */
  apply() {
    const i = this.app.ins, sel = this.onlySel ? store.get('selected') : null; if (i.section !== this.on || i.sectionPart !== sel) i.setSection(this.on, sel); this.frame.visible = this.on; if (!this.on) { this.app.dirty(); return; } i.bounds(sel, this.box); const c = this.box.getCenter(new THREE.Vector3()), s = this.box.getSize(new THREE.Vector3()).multiplyScalar(.5), n = this.normal(); if (!sel) { c.x = 0; c.z = 0; s.x = s.z = 1.32; } const half = Math.abs(n.x) * s.x + Math.abs(n.y) * s.y + Math.abs(n.z) * s.z; const d = n.dot(c) + half * this.pos * 1.001; const g = this.flip ? -1 : 1; this.clip.value.set(n.x * g, n.y * g, n.z * g, d * g);
    const p = c.clone().addScaledVector(n, d - n.dot(c)), u = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < .9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize(), v = new THREE.Vector3().crossVectors(n, u); const ext = (q: THREE.Vector3) => (Math.abs(q.x) * s.x + Math.abs(q.y) * s.y + Math.abs(q.z) * s.z) * 1.05, a = ext(u), b = ext(v), C = new THREE.Color(0xC2A46D), P = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => p.clone().addScaledVector(u, x * a).addScaledVector(v, y * b)); this.frame.clearLines(); for (let k = 0; k < 4; k++) this.frame.seg(P[k], P[(k + 1) % 4], C, .75); this.frame.commit(); this.app.dirty();
  }
}
