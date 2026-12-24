import * as THREE from 'three';
import type { App } from '../core/app';
import { store } from '../core/state';
import { HOME } from '../camera/rig';
import { LOOK } from '../scene/environment';
/** 二十秒开场：非均匀三次样条镜头。所有画面均为实时渲染；路径净空由 scripts/validation/intro-clearance.mjs 逐帧核验。 */
export const DUR = 20;
type Key = [t: number, px: number, py: number, pz: number, lx: number, ly: number, lz: number, fov: number];
const homePos = (r: number) => { const s = Math.sin(HOME.phi); return [HOME.target.x + r * s * Math.sin(HOME.theta), HOME.target.y + r * Math.cos(HOME.phi), HOME.target.z + r * s * Math.cos(HOME.theta)] as const; };
export function keys(homeR: number, homeFov = 30): Key[] {
  const h = homePos(homeR), T = HOME.target; return [
    [0, .62, 2.56, 1.40, .24, 2.37, .84, 24], [2, .34, 2.52, 1.42, .02, 2.375, .86, 24], [4, -.06, 2.50, 1.52, -.34, 2.375, .80, 26],
    [5.6, -.24, 2.47, 1.56, -.70, 2.405, .80, 23], [7.0, -.40, 2.40, 1.80, -.80, 2.36, .84, 25], [8.4, -.46, 2.06, 2.36, -.92, 1.86, 1.00, 31],
    [9.8, .10, 2.98, 2.06, .06, 2.45, .20, 34], [11.2, .66, 2.84, .88, .10, 2.48, .05, 40], [12.8, .50, 2.76, .66, -.08, 2.62, -.34, 42],
    [14.0, 1.02, 3.02, 1.36, .0, 2.30, 0, 38], [15.5, 2.16, 2.98, 3.90, .0, 1.86, 0, 33], [17.2, h[0] * .985, h[1], h[2] * .985, T.x, T.y, T.z, homeFov], [20, h[0], h[1], h[2], T.x, T.y, T.z, homeFov] ];
}
export function sampleKeys(K: Key[], t: number): number[] {                       // 有限差分切线的 Hermite 插值，速度连续
  let i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++; const a = K[i], b = K[i + 1], h = b[0] - a[0], u = Math.min(1, Math.max(0, (t - a[0]) / h)); const m = (j: number, k: number) => j <= 0 || j >= K.length - 1 ? 0 : (K[j + 1][k] - K[j - 1][k]) / (K[j + 1][0] - K[j - 1][0]); const u2 = u * u, u3 = u2 * u; return [1, 2, 3, 4, 5, 6, 7].map(k => (2 * u3 - 3 * u2 + 1) * a[k] + (u3 - 2 * u2 + u) * h * m(i, k) + (-2 * u3 + 3 * u2) * b[k] + (u3 - u2) * h * m(i + 1, k));
}
export class Intro {
  t = 0; on = false; private K: Key[] = []; private el: HTMLElement; private az = 0; private prevDof = false; onEnd: (() => void) | null = null;
  constructor(private app: App, el: HTMLElement) { this.el = el; }
  play() { const a = this.app; if (this.on) return; this.on = true; this.t = 0; { const q = a.rig.homeShot(); this.K = keys(q.radius, q.fov); } store.set('intro', true); this.prevDof = a.pipe.dof.on; a.rig.free = () => { this.pose(); return true; }; a.rig.locked = true; a.ins.mech.home(false); a.ins.mech.joints.sanchen.spin(5); a.ins.mech.joints.siyou.set(-24); a.ins.mech.joints.siyou.spin(7); a.pipe.dof.on = store.get('quality') !== 'low'; this.az = store.get('keyAzimuth'); a.pipe.fade = 0; }
  private pose() { const p = this.app.rig.persp, s = sampleKeys(this.K, this.t); p.position.set(s[0], s[1], s[2]); p.up.set(0, 1, 0); p.lookAt(s[3], s[4], s[5]); const asp = this.app.rig.w / this.app.rig.h; p.fov = asp < 1 ? Math.min(s[6] * (1 + .5 * (1 - THREE.MathUtils.smoothstep(this.t, 13, 17))), 66) : s[6]; this.app.pipe.dof.focus = Math.hypot(s[0] - s[3], s[1] - s[4], s[2] - s[5]); this.app.pipe.dof.aperture = .0085 * (1 - THREE.MathUtils.smoothstep(this.t, 13.5, 17)); }
  update(dt: number) {
    if (!this.on) return false; this.t += dt; const t = this.t, S = THREE.MathUtils.smoothstep, e = this.app.env; this.app.pipe.fade = S(t, .15, 2.2);
    const sw = S(t, .3, 4.6), key = LOOK[store.get('env')].key; e.look.key = [key[0] + (1 - sw) * -3.4 + Math.sin(S(t, 4, 9) * Math.PI) * 1.4, key[1] - (1 - sw) * 3.2, key[2] + (1 - sw) * 1.8]; e.keyScale = .25 + .75 * S(t, .2, 3.4) + .35 * Math.sin(S(t, 3.6, 13) * Math.PI); e.look.env = LOOK[store.get('env')].env * (.35 + .65 * S(t, 1.5, 6)); e.applyLook(); e.grade(this.app.pipe);
    const q = t > 16.6 && t < 19.4; this.el.classList.toggle('show', q); if (t >= DUR) this.stop(); return true;
  }
  stop() { if (!this.on) return; const a = this.app; this.on = false; this.el.classList.remove('show'); a.rig.free = null; a.rig.locked = false; a.pipe.fade = 1; a.pipe.dof.on = this.prevDof; a.ins.mech.joints.sanchen.stop(); a.ins.mech.joints.siyou.stop(); const skipped = this.t < DUR - .1; a.env.look.key = [...LOOK[store.get('env')].key]; a.env.look.env = LOOK[store.get('env')].env; a.env.keyScale = 1; a.env.applyLook(); a.env.grade(a.pipe); a.rig.home(0); if (skipped) a.ins.mech.home(true); else a.ins.mech.home(true); void this.az; store.set('intro', false); a.dirty(); this.onEnd?.(); }
}
