import * as THREE from 'three';
/** 观察相机：阻尼惯性环绕、向光标缩放、平移、飞行过渡、透视/正交等效切换、自适应裁切面与灵敏度。 */
export interface Shot { target: THREE.Vector3; theta: number; phi: number; radius: number; fov?: number }
const clamp = THREE.MathUtils.clamp, smooth = (t: number) => t * t * t * (t * (6 * t - 15) + 10);
export const HOME: Shot = { target: new THREE.Vector3(0, 1.66, 0), theta: .46, phi: 1.405, radius: 7.4, fov: 30 };
export class Rig {
  persp = new THREE.PerspectiveCamera(30, 1, .05, 120); orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -40, 120); ortho = false; w = 1; h = 1;
  target = HOME.target.clone(); theta = HOME.theta; phi = HOME.phi; radius = HOME.radius; fov = 30;
  private g = { target: HOME.target.clone(), theta: HOME.theta, phi: HOME.phi, radius: HOME.radius, fov: 30 }; private vel = { th: 0, ph: 0 }; private held = false;
  private fly: { a: Shot; b: Shot; t: number; d: number; done?: () => void } | null = null; locked = false; autoOrbit = 0; minR = .045; maxR = 9.5; farPlane = 120; free: (() => boolean) | null = null; private last = ''; moved = true; shift: [number, number] = [0, 0]; shiftTo: [number, number] = [0, 0]; floor = .035;
  get cam(): THREE.PerspectiveCamera | THREE.OrthographicCamera { return this.ortho ? this.orthoCam : this.persp; }
  resize(w: number, h: number) { this.w = w; this.h = h; this.last = ''; }
  /** 竖屏时按宽度适配构图。 */
  get fit() { const a = this.w / this.h; return a < 1.15 ? Math.min(1.15 / a, 2.3) : 1; }
  get flying() { return !!this.fly; }
  private wake() { this.fly = null; }
  grab() { this.held = true; this.vel.th = this.vel.ph = 0; this.wake(); }
  release() { this.held = false; }
  private speed() { return clamp(this.radius / 2.2, .16, 1); }
  rotate(dx: number, dy: number, fine = false) { if (this.locked) return; const k = 4.4 / this.h * (fine ? .15 : 1) * (.45 + .55 * this.speed()); this.g.theta -= dx * k; this.g.phi = clamp(this.g.phi - dy * k, .02, 3.05); this.vel.th = -dx * k * 60; this.vel.ph = -dy * k * 60; }
  pan(dx: number, dy: number, fine = false) { if (this.locked) return; this.wake(); const s = 2 * Math.tan(this.persp.fov * Math.PI / 360) * this.radius / this.h * (fine ? .2 : 1), m = this.cam.matrixWorld.elements; this.g.target.addScaledVector(new THREE.Vector3(m[0], m[1], m[2]), -dx * s).addScaledVector(new THREE.Vector3(m[4], m[5], m[6]), dy * s); this.g.target.clamp(new THREE.Vector3(-5, -.1, -6), new THREE.Vector3(5, 6, 5)); }
  /** f<1 推近；at 为指向的世界点时向该点推进。 */
  zoom(f: number, at?: THREE.Vector3 | null) { if (this.locked) return; this.wake(); const r0 = this.g.radius, r1 = clamp(r0 * f, this.minR, this.maxR); if (at && r1 < r0) this.g.target.lerp(at, (1 - r1 / r0) * .85); this.g.radius = r1; }
  setFov(f: number) { this.g.fov = clamp(f, .6, 75); }
  goto(s: Partial<Shot>, d = 1.5, done?: () => void) { const a: Shot = { target: this.target.clone(), theta: this.theta, phi: this.phi, radius: this.radius, fov: this.fov }; let th = s.theta ?? a.theta; th = a.theta + Math.atan2(Math.sin(th - a.theta), Math.cos(th - a.theta)); const b: Shot = { target: (s.target ?? a.target).clone(), theta: th, phi: clamp(s.phi ?? a.phi, .02, 3.05), radius: clamp(s.radius ?? a.radius, this.minR, this.maxR), fov: s.fov ?? a.fov }; this.vel.th = this.vel.ph = 0; if (d <= 0) { this.apply(b); this.fly = null; done?.(); return; } this.fly = { a, b, t: 0, d, done }; }
  private apply(s: Shot) { this.target.copy(s.target); this.theta = s.theta; this.phi = s.phi; this.radius = s.radius; this.fov = s.fov ?? this.fov; this.g.target.copy(s.target); this.g.theta = s.theta; this.g.phi = s.phi; this.g.radius = s.radius; this.g.fov = this.fov; }
  /** 默认构图：横屏按高度取景；竖屏后退并加大视角，保证整座仪器入画。 */
  homeShot(): Shot & { fov: number } { const a = this.w / this.h; if (a >= 1.15) return { ...HOME, fov: 30 }; const r = 9.3; return { ...HOME, target: HOME.target.clone().setY(1.6), radius: r, fov: Math.min(64, 2 * Math.atan(2.22 / (r * a)) * 180 / Math.PI) }; }
  home(d = 1.6) { this.goto(this.homeShot(), d); }
  shot(): Shot { return { target: this.target.clone(), theta: this.theta, phi: this.phi, radius: this.radius, fov: this.fov }; }
  /** 取景至包围盒：dir 为期望视向（自目标指向相机）。 */
  frame(b: THREE.Box3, dir?: THREE.Vector3, d = 1.3, pad = 1.25) { const c = b.getCenter(new THREE.Vector3()), r = Math.max(b.getSize(new THREE.Vector3()).length() / 2, .018), s: Partial<Shot> = { target: c, radius: r * pad / Math.sin(Math.min(this.persp.fov, 34) * Math.PI / 360) * Math.min(this.fit, 1.9), fov: 30 }; if (dir) { const q = new THREE.Spherical().setFromVector3(dir); s.theta = q.theta; s.phi = q.phi; } this.goto(s, d); }
  update(dt: number) {
    const e = Math.min(dt, .05); const qs = 1 - Math.exp(-e * 5), fr = this.free?.(); for (const i of [0, 1] as const) { const t = fr ? 0 : this.shiftTo[i]; this.shift[i] = Math.abs(t - this.shift[i]) < .0004 ? t : this.shift[i] + (t - this.shift[i]) * qs; }
    if (this.fly) { const f = this.fly; f.t = Math.min(1, f.t + dt / f.d); const k = smooth(f.t), a = f.a, b = f.b; const lr = Math.log(a.radius) + (Math.log(b.radius) - Math.log(a.radius)) * k; this.apply({ target: a.target.clone().lerp(b.target, k), theta: a.theta + (b.theta - a.theta) * k, phi: a.phi + (b.phi - a.phi) * k, radius: Math.exp(lr), fov: a.fov! + (b.fov! - a.fov!) * k }); if (f.t >= 1) { this.fly = null; f.done?.(); } }
    else {
      if (!this.held) { const q = Math.exp(-e * 3.6); this.vel.th *= q; this.vel.ph *= q; if (Math.abs(this.vel.th) + Math.abs(this.vel.ph) > .0008) { this.g.theta += this.vel.th * e; this.g.phi = clamp(this.g.phi + this.vel.ph * e, .02, 3.05); } else this.vel.th = this.vel.ph = 0; if (this.autoOrbit) this.g.theta += this.autoOrbit * e; }
      const k = 1 - Math.exp(-e * 15), kz = 1 - Math.exp(-e * 9); const L = (c: number, g: number, q: number) => Math.abs(g - c) < 1e-5 * Math.max(1, Math.abs(g)) ? g : c + (g - c) * q; this.theta = L(this.theta, this.g.theta, k); this.phi = L(this.phi, this.g.phi, k); this.radius = L(this.radius, this.g.radius, kz); this.fov = L(this.fov, this.g.fov, kz); if (this.target.distanceToSquared(this.g.target) < 1e-10) this.target.copy(this.g.target); else this.target.lerp(this.g.target, k);
    }
    const p = this.persp; if (!this.free?.()) { const s = Math.sin(this.phi), o = new THREE.Vector3(s * Math.sin(this.theta), Math.cos(this.phi), s * Math.cos(this.theta)); p.position.copy(this.target).addScaledVector(o, this.radius); if (p.position.y < this.floor) p.position.y = this.floor; p.up.set(0, 1, 0); if (s < .03) p.up.set(-Math.sin(this.theta), 0, -Math.cos(this.theta)); p.lookAt(this.target); p.fov = this.fov; }
    p.aspect = this.w / this.h; p.near = this.free?.() ? .004 : clamp(this.radius * .022, .0025, .09); p.far = this.farPlane; p.setViewOffset(this.w, this.h, this.shift[0] * this.w, this.shift[1] * this.h, this.w, this.h); p.updateMatrixWorld();
    if (this.ortho) { const o = this.orthoCam, hh = Math.tan(this.fov * Math.PI / 360) * this.radius, hw = hh * p.aspect; o.left = -hw; o.right = hw; o.top = hh; o.bottom = -hh; o.near = -30; o.far = 60; o.position.copy(p.position); o.quaternion.copy(p.quaternion); o.setViewOffset(this.w, this.h, this.shift[0] * this.w, this.shift[1] * this.h, this.w, this.h); o.updateMatrixWorld(); }
    const c = this.cam, key = c.matrixWorld.elements.map(x => x.toFixed(5)).join() + c.projectionMatrix.elements.map(x => x.toFixed(5)).join(); this.moved = key !== this.last; this.last = key;
  }
}
