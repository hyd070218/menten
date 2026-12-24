import * as THREE from 'three';
import type { App } from '../core/app';
import { DIM } from '../models/loader';
import { dirToSight, DU, wrap360, wrap180 } from '../mechanics/kinematics';
import { BODIES, RING_XIU, xiuOf, duText, shichen, type BodyId } from '../astronomy/time';
import { Lines } from '../scene/overlay';
import { store } from '../core/state';
export interface Target { key: string; name: string; sub: string; ra: number; dec: number; mag: number; body?: BodyId }
/** 天文观测：目标坐标解算、仪器照准、窥管第一人称视野。相机严格放在模型窥管的几何轴线上。 */
export class Observatory {
  target: Target | null = null; tube = false; fov = 2.6; track = false; private beam = new Lines(6, { width: 1.5, hidden: .3, opacity: .9 }); private mark = new Lines(80, { width: 1.6, hidden: 0 }); onChange: (() => void) | null = null; list: Target[] = [];
  constructor(private app: App) { app.overlay.add(this.beam, this.mark); this.beam.visible = this.mark.visible = false; }
  init() { const d = this.app.env.celestial!.data; const seen = new Set<string>(); this.list = [...d.stars].sort((a, b) => a[5] - b[5]).filter(s => { if (seen.has(s[1])) return false; seen.add(s[1]); return true; }).map(s => ({ key: 's' + s[0], name: s[1], sub: s[2] || '', ra: s[3], dec: s[4], mag: s[5] })); }
  bodies(): Target[] { return BODIES.map(b => { const e = this.app.clock.body(b.id); return { key: 'b' + b.id, name: b.name, sub: b.old, ra: e.ra, dec: e.dec, mag: e.mag, body: b.id }; }); }
  /** 当日真赤道坐标。 */
  now(t: Target) { return t.body ? this.app.clock.body(t.body) : this.app.clock.toDate(t.ra, t.dec); }
  altAz(t: Target) { const q = this.now(t); return this.app.clock.altAz(q.ra, q.dec); }
  suggestions(n = 14): Target[] { const L = [...this.bodies().filter(b => b.body !== 'Sun'), ...this.list.slice(0, 90)]; return L.filter(t => this.altAz(t).alt > 12).slice(0, n); }
  search(s: string): Target[] { s = s.trim().toLowerCase(); if (!s) return this.suggestions(); return [...this.bodies(), ...this.list].filter(t => t.name.includes(s) || t.sub.toLowerCase().includes(s)).slice(0, 24); }
  choose(t: Target | null) { this.target = t; this.draw(); this.app.dirty(); this.onChange?.(); }
  /** 目标在世界中的方向 → 四游仪时角、窥管去极角（按仪器自身极轴解算，因此可如实反映纬度不符时的偏差）。 */
  sightFor(t: Target) { const q = this.now(t), d = this.app.env.celestial!.dir(q.ra, q.dec), f = THREE.MathUtils.degToRad(DIM.latitude); return dirToSight(d.x, d.y * Math.sin(f) - d.z * Math.cos(f), d.y * Math.cos(f) + d.z * Math.sin(f)); }
  aim(t = this.target) { if (!t) return; const s = this.sightFor(t), m = this.app.ins.mech; m.joints.siyou.moveTo(s.H, 3.2); m.joints.tube.moveTo(s.p, 3.2); }
  /** 三辰仪随天：令环上春分点与真春分点相合。 */
  alignSky() { this.app.ins.mech.joints.sanchen.moveTo(this.app.clock.lst(), 3); }
  /** 依古法：转动三辰仪，使环上某宿起点对准该宿距星。 */
  alignXiu(name: string) { const x = this.app.env.celestial!.data.xiu.find(q => q[0] === name), r = RING_XIU.find(q => q.name === name || (name === '虚' && q.name === '虛') || (name === '娄' && q.name === '婁') || (name === '毕' && q.name === '畢') || (name === '参' && q.name === '參') || (name === '张' && q.name === '張') || (name === '轸' && q.name === '軫')); if (!x || !r) return; const e = this.app.clock.toDate(x[2], x[3]), s = this.sightFor({ key: '', name, sub: '', ra: x[2], dec: x[3], mag: 3 }); void e; this.app.ins.mech.joints.sanchen.moveTo(s.H + r.start, 3); }
  /** 当代真实宿度表（以距星实际赤经为界）。 */
  trueXiu() { return this.app.env.celestial!.data.xiu.map(x => ({ name: x[0], start: this.app.clock.toDate(x[2], x[3]).ra, ra: x[2], dec: x[3], star: x[4] })); }
  westXiu(ra: number) { const T = this.trueXiu(); return T.reduce((a, b) => wrap360(ra - b.start) < wrap360(ra - a.start) ? b : a); }
  /** 环上读数：完全由当前关节角与铭刻得到。 */
  readings() { const p = this.app.ins.mech.pose(), ring = wrap360(p.sanchen - p.siyou), x = xiuOf(ring, RING_XIU); return { ke: shichen(p.siyou), H: p.siyou, qj: duText(p.tube), qjDeg: p.tube, xiu: x.name, into: duText(x.into), intoDeg: x.into, ringRA: ring }; }
  sky() { const c = this.app.env.celestial!, l = this.app.ins.sightLine(), e = c.fromWorld(l.d), a = Math.asin(l.d.y) * 180 / Math.PI, z = wrap360(Math.atan2(l.d.x, -l.d.z) * 180 / Math.PI); return { ra: e.ra, dec: e.dec, alt: a, az: z }; }
  /** 视轴与目标的夹角（度）。 */
  error() { if (!this.target) return null; const q = this.now(this.target), d = this.app.env.celestial!.dir(q.ra, q.dec), l = this.app.ins.sightLine(); return d.angleTo(l.d) * 180 / Math.PI; }
  enterTube(on: boolean) {
    if (this.tube === on) return; const a = this.app, r = a.rig; if (on && store.get('env') !== 'sky') store.set('env', 'sky'); this.tube = on; this.app.pipe.dof.on = false; if (on) { r.free = () => { const l = a.ins.sightLine(), p = r.persp, h = DIM.siyou.tube.half; p.position.copy(l.o).addScaledVector(l.d, -(h + .034)); const up = a.ins.polarAxis(new THREE.Vector3()); if (Math.abs(up.dot(l.d)) > .985) up.set(0, 1, 0); p.up.copy(up); p.lookAt(p.position.clone().add(l.d)); p.fov = this.fov; return true; }; r.locked = true; } else { r.free = null; r.locked = false; r.goto({ target: new THREE.Vector3(0, 2.36, 0), theta: .6, phi: 1.5, radius: 4.6 * r.fit, fov: 30 }, 1.4); } a.dirty(); this.onChange?.();
  }
  /** 窥管视野中拖动 = 微调仪器。 */
  nudge(dx: number, dy: number, fine: boolean, wheel = false) { if (!this.tube) return false; const m = this.app.ins.mech; if (wheel) { this.fov = THREE.MathUtils.clamp(this.fov * Math.exp(dy * .002), 1.3, 40); this.app.dirty(); return true; } const k = this.fov / this.app.rig.h * (fine ? .2 : 1), p = Math.max(.12, Math.sin(m.joints.tube.angle * Math.PI / 180)); m.joints.siyou.set(m.joints.siyou.angle - dx * k / p); m.joints.tube.set(m.joints.tube.angle - dy * k); this.app.ins.apply(); this.app.env.key.shadow.needsUpdate = true; this.app.dirty(); return true; }
  private draw() { const c = this.app.env.celestial; this.mark.visible = !!(this.target && c); if (!this.target || !c) return; const q = this.now(this.target), d = c.dir(q.ra, q.dec), u = new THREE.Vector3().crossVectors(d, Math.abs(d.y) < .95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize(), v = new THREE.Vector3().crossVectors(d, u), o = d.clone().multiplyScalar(350), R = 350 * Math.tan((this.tube ? this.fov * .035 : .9) * Math.PI / 180), C = new THREE.Color(0xE6C687); this.mark.clearLines(); for (let i = 0; i < 4; i++) this.mark.circle(o, u, v, R, C, .95, i * Math.PI / 2 + .3, i * Math.PI / 2 + 1.27, 14); this.mark.position.copy(this.app.rig.persp.position); this.mark.commit(); }
  update() {
    const sky = store.get('env') === 'sky', obs = store.get('mode') === 'observe'; if (this.target && obs && sky) { this.draw(); if (this.track) { const s = this.sightFor(this.target), m = this.app.ins.mech.joints; if (!m.siyou.moving && !m.tube.moving && (Math.abs(wrap180(s.H - m.siyou.angle)) > .004 || Math.abs(s.p - m.tube.angle) > .004)) { const far = Math.abs(wrap180(s.H - m.siyou.angle)) > .2; m.siyou.set(s.H); m.tube.set(s.p); this.app.ins.apply(); if (far) { this.app.env.key.shadow.needsUpdate = true; this.app.dirty(); } else this.app.pipe.soften(); } } } else this.mark.visible = false;
    const b = obs && sky && !this.tube; if (this.beam.visible !== b) this.beam.visible = b; if (b) { const l = this.app.ins.sightLine(), C = new THREE.Color(0xE6C687); this.beam.clearLines().seg(l.o.clone().addScaledVector(l.d, .64), l.o.clone().addScaledVector(l.d, 340), C, .55).commit(); }
  }
  static DU = DU;
}
