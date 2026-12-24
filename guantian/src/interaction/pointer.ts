import * as THREE from 'three';
import type { App } from '../core/app';
import type { Picker, Hit } from './picker';
import { store } from '../core/state';
import { DU, type JointId } from '../mechanics/kinematics';
/**
 * 鼠标 / 触控统一处理。
 * 左键或单指：环绕；右键、中键或双指：平移；滚轮或捏合：缩放；单击选择；双击聚焦；长按查看；机械模式下拖动活动部件即转动机械。
 */
export class Pointer {
  private ps = new Map<number, { x: number; y: number }>(); private kind: 'none' | 'orbit' | 'pan' | 'pinch' | 'joint' | 'probe' = 'none'; private downAt = 0; private moved = 0; private lastTap = { t: 0, x: 0, y: 0 }; private pinch = { d: 0, x: 0, y: 0 }; private timer = 0; private j: { id: JointId; p: THREE.Vector3; goal: number } | null = null; private hoverT = 0; private hx = -1; private hy = -1; private btn = 0;
  onTap: ((h: Hit | null, x: number, y: number) => boolean) | null = null; onLong: ((h: Hit) => void) | null = null; onFocus: ((h: Hit) => void) | null = null; onJoint: ((id: JointId | null, speed: number) => void) | null = null; onMoveRaw: ((x: number, y: number) => void) | null = null; onUserAct: (() => void) | null = null; canJoint: (() => boolean) = () => store.get('mode') === 'mech'; interceptDrag: ((dx: number, dy: number, fine: boolean) => boolean) | null = null; enabled = true;
  constructor(private app: App, private picker: Picker, private el: HTMLElement) {
    el.addEventListener('pointerdown', e => this.down(e)); el.addEventListener('pointermove', e => this.move(e)); for (const k of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(k, e => this.up(e as PointerEvent)); el.addEventListener('wheel', e => this.wheel(e), { passive: false }); el.addEventListener('contextmenu', e => e.preventDefault()); el.addEventListener('pointerleave', () => { this.hx = -1; store.set('hovered', null); }); for (const k of ['touchstart', 'touchmove', 'gesturestart', 'gesturechange']) el.addEventListener(k, e => e.preventDefault(), { passive: false });
  }
  private jointOf(h: Hit | null): JointId | null { return h?.node.joint ?? null; }
  private down(e: PointerEvent) {
    if (!this.enabled) return; this.onUserAct?.(); this.el.setPointerCapture(e.pointerId); this.ps.set(e.pointerId, { x: e.clientX, y: e.clientY }); store.set('hovered', null);
    if (this.ps.size === 1) {
      this.downAt = performance.now(); this.moved = 0; this.btn = e.button; const pan = e.button === 2 || e.button === 1; this.kind = pan ? 'pan' : 'orbit';
      if (!pan && this.canJoint()) { const h = this.picker.pick(e.clientX, e.clientY), id = this.jointOf(h); if (h && id) { this.kind = 'joint'; this.j = { id, p: h.point.clone(), goal: this.app.ins.mech.joints[id].angle }; this.app.ins.mech.joints[id].grab(this.j.goal); this.onJoint?.(id, 0); } }
      if (this.kind === 'orbit') this.app.rig.grab(); clearTimeout(this.timer); if (e.pointerType !== 'mouse') this.timer = window.setTimeout(() => { if (this.moved < 9 && this.ps.size === 1) { const h = this.picker.pick(e.clientX, e.clientY); if (h) { this.onLong?.(h); this.downAt = -1e9; navigator.vibrate?.(12); } } }, 520);
    } else if (this.ps.size === 2) { clearTimeout(this.timer); if (this.kind === 'joint') this.endJoint(); this.kind = 'pinch'; this.moved = 99; this.app.rig.grab(); const [a, b] = [...this.ps.values()]; this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  }
  private move(e: PointerEvent) {
    this.onMoveRaw?.(e.clientX, e.clientY); const p = this.ps.get(e.pointerId); if (!p) { if (e.pointerType === 'mouse') { this.hx = e.clientX; this.hy = e.clientY; } return; } const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; this.moved += Math.abs(dx) + Math.abs(dy); if (this.moved < 4) return; const fine = e.shiftKey;
    if (this.kind === 'orbit') { if (!this.interceptDrag?.(dx, dy, fine)) this.app.rig.rotate(dx, dy, fine); } else if (this.kind === 'pan') this.app.rig.pan(dx, dy, fine);
    else if (this.kind === 'pinch' && this.ps.size >= 2) { const [a, b] = [...this.ps.values()], d = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2; if (!this.interceptDrag?.(0, (this.pinch.d - d), fine)) { this.app.rig.zoom(Math.pow(this.pinch.d / Math.max(d, 1), 1.15), this.under(x, y)); this.app.rig.pan(x - this.pinch.x, y - this.pinch.y); } this.pinch = { d, x, y }; }
    else if (this.kind === 'joint' && this.j) this.drag(dx, dy, fine);
  }
  /** 屏幕位移投影到抓取点绕轴运动的切向上，换算为关节角增量。 */
  private drag(dx: number, dy: number, fine: boolean) {
    const j = this.j!, ins = this.app.ins, rig = this.app.rig, cam = rig.cam, ax = j.id === 'tube' ? ins.crossAxis() : ins.polarAxis(), c = ins.pivot(j.id === 'sanchen' ? 'sanchen' : 'siyou'), sg = j.id === 'tube' ? 1 : -1; const jt = ins.mech.joints[j.id];
    const rel = j.p.clone().sub(c), t = new THREE.Vector3().crossVectors(ax, rel).multiplyScalar(sg), a = j.p.clone().project(cam as THREE.PerspectiveCamera), b = j.p.clone().addScaledVector(t, .01).project(cam as THREE.PerspectiveCamera), sx = (b.x - a.x) * rig.w / 2 / .01, sy = -(b.y - a.y) * rig.h / 2 / .01, l2 = Math.max(sx * sx + sy * sy, 900 + (rig.h * .12) ** 2); let d = (dx * sx + dy * sy) / l2 * 180 / Math.PI; d = THREE.MathUtils.clamp(d, -14, 14) * (fine ? .15 : 1);
    j.goal = jt.clamp(j.goal + d); const g = store.get('snap') ? Math.round(j.goal / DU) * DU : j.goal; jt.grab(g); j.p.sub(c).applyAxisAngle(ax, d * sg * Math.PI / 180).add(c); this.onJoint?.(j.id, Math.abs(jt.vel));
  }
  private endJoint() { if (this.j) { this.app.ins.mech.joints[this.j.id].release(store.get('snap') ? DU : 0); this.j = null; this.onJoint?.(null, 0); } }
  private up(e: PointerEvent) {
    if (!this.ps.delete(e.pointerId)) return; clearTimeout(this.timer); if (this.ps.size) { if (this.kind === 'pinch') { this.kind = 'none'; } return; } const quick = performance.now() - this.downAt < 450 && this.moved < (e.pointerType === 'mouse' ? 5 : 12); this.app.rig.release(); if (this.kind === 'joint') this.endJoint(); this.kind = 'none'; if (!quick || this.btn !== 0 || e.type !== 'pointerup') return;
    const now = performance.now(), dbl = now - this.lastTap.t < 340 && Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 26; this.lastTap = { t: dbl ? 0 : now, x: e.clientX, y: e.clientY }; const h = this.picker.pick(e.clientX, e.clientY, store.get('mode') === 'measure'); if (dbl && h) { this.onFocus?.(h); return; } this.onTap?.(h, e.clientX, e.clientY);
  }
  private under(x: number, y: number) { const h = this.picker.pick(x, y); return h ? h.point : null; }
  private wheel(e: WheelEvent) { e.preventDefault(); if (!this.enabled) return; this.onUserAct?.(); const d = THREE.MathUtils.clamp(e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY, -160, 160); if (this.interceptDrag?.(0, d * .6, e.shiftKey)) return; this.app.rig.zoom(Math.exp(d * (e.shiftKey ? .0004 : .0014)), d < 0 ? this.under(e.clientX, e.clientY) : null); }
  /** 悬停检测（节流，仅鼠标且空闲时）。 */
  update(dt: number) { this.hoverT += dt; if (this.hx < 0 || this.ps.size || this.hoverT < .07 || !this.enabled) return; this.hoverT = 0; if (this.hx === (this as any)._x && this.hy === (this as any)._y && !this.app.rig.moved) return; (this as any)._x = this.hx; (this as any)._y = this.hy; const h = this.picker.pick(this.hx, this.hy); store.set('hovered', h?.node.part.id ?? null); this.el.style.cursor = h ? (this.canJoint() && h.node.joint ? 'grab' : 'pointer') : 'default'; }
  get hover() { return { x: this.hx, y: this.hy }; }
}
