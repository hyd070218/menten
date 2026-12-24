import * as THREE from 'three';
import { Pipeline, QUALITY } from './pipeline';
import { store, type EnvId, type QualityId } from './state';
import { Instrument } from '../models/instrument';
import { Environment } from '../scene/environment';
import { Rig } from '../camera/rig';
import { shared, makeBronze, setSection } from '../materials/bronze';
import { loadTexture, bestTier, DIM } from '../models/loader';
import { asset, fetchBinary } from '../utils/assets';
import { Lines, Dust } from '../scene/overlay';
import { SkyClock } from '../astronomy/time';
import type { SkyData } from '../scene/sky';
/** 应用核心：主循环、资源分阶段加载、按需渲染。各功能模块以 plugin 形式挂接。 */
export interface Plugin { update?(dt: number, t: number): boolean | void; }
export class App {
  r: THREE.WebGLRenderer; pipe: Pipeline; ins = new Instrument(); env: Environment; rig = new Rig(); clock = new SkyClock(); overlay = new THREE.Scene(); dust = new Dust(); plugins: Plugin[] = []; time = 0; fps = 60; dpr = 1; private lastT = 0; private slow = 0; private acc = 0; private lastCh = 0; private still = false; private idleN = 0; private poked = true; /** 测试用：锁定内部分辨率 */ fixedRes = false; private mats = new THREE.Group(); frames = 0; skyDirty = true; maxAccum = 0; hold = false; private cross: { rt: THREE.WebGLRenderTarget; m: THREE.Mesh; t: number } | null = null;
  constructor(public canvas: HTMLCanvasElement) {
    this.r = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: false }); this.r.toneMapping = THREE.NoToneMapping; this.r.outputColorSpace = THREE.LinearSRGBColorSpace; this.r.shadowMap.enabled = true; this.r.shadowMap.type = THREE.PCFShadowMap; this.r.info.autoReset = false;
    this.pipe = new Pipeline(this.r); this.env = new Environment(this.r, this.ins); this.overlay.matrixWorldAutoUpdate = true; this.overlay.add(this.mats); this.dust.visible = true; this.overlay.add(this.dust);
    shared.uClipCam.value.set(0, 0, 0);
  }
  async boot(progress: (f: number, s: string) => void) {
    progress(.04, '取青铜之色'); const [mk, nr, ns] = await Promise.all([loadTexture('bronze_masks.webp'), loadTexture('bronze_normal.webp'), loadTexture('surface_noise.webp')]); shared.uMasks.value = mk; shared.uDetailN.value = nr; this.env.init(ns);
    progress(.18, '置规环、立龙柱'); await this.ins.load('lo', f => progress(.18 + f * .42, '置规环、立龙柱'));
    progress(.62, '列星辰于穹'); const get = async (p: string) => { const q = await fetch(asset(p)); if (!q.ok) throw new Error(`${p}: HTTP ${q.status}`); return q; }; const [sky, bin, mw] = await Promise.all([get('data/sky.json').then(x => x.json() as Promise<SkyData>), fetchBinary('data/stars.bin'), loadTexture('milkyway.webp', true)]); this.env.setSky(sky, bin, mw); this.overlay.add(this.env.celestial!.overlay);
    progress(.80, '燃灯'); this.setQuality(store.get('quality')); this.env.use(store.get('env')); this.rig.farPlane = store.get('env') === 'sky' ? 900 : 120; this.env.grade(this.pipe); this.resize(); this.ins.apply(); progress(.88, '燃灯');
    await this.compile(this.env.scene); progress(.97, '燃灯');
    store.on('env', v => this.switchEnv(v)); store.on('quality', v => { this.setQuality(v); this.resize(); void this.loadDetail(); }); for (const k of ['envBrightness', 'keyAzimuth', 'keyElevation'] as const) store.on(k, () => { this.env.applyLook(); this.env.grade(this.pipe); this.dirty(); });
    store.on('ortho', v => { this.rig.ortho = v; this.dirty(); }); store.on('finish', v => { this.finish = v; }, true);
  }
  /** 着色器异步编译：显卡驱动支持并行编译时不阻塞界面；最多等 15 秒。 */
  private compile(o: THREE.Object3D) { return Promise.race([this.r.compileAsync(o, this.rig.persp, this.env.scene).then(() => {}, () => {}), new Promise<void>(r => setTimeout(r, 15000))]); }
  /** 空闲时预备其余环境与剖切着色器，使首次切换流畅。片头播放期间暂停。 */
  async warm() {
    const rest = async () => { do await new Promise<void>(r => setTimeout(r, 900)); while (store.get('intro') || document.hidden || this.time - this.lastCh < .8); };
    for (const id of ['sky', 'lab', 'hall'] as EnvId[]) { if (this.env.groups[id]) continue; await rest(); await this.compile(this.env.prepare(id)); }
    await rest(); const m = makeBronze(); setSection(m, true); await this.compile(new THREE.Mesh(new THREE.BufferGeometry(), m)); await rest(); await this.compile(this.ins.caps.prepare());
  }
  private finish = 'aged';
  /** 首屏之后按画质加载精细模型；失败时保留低模继续可用。 */
  async loadDetail(on?: (f: number) => void) {
    const want = () => bestTier(QUALITY[store.get('quality')].tier), goal = want(), seq: ('mid' | 'hi')[] = goal === 'hi' ? ['mid', 'hi'] : ['mid'];      // 先中档后高档：细节尽早出现，中档又供运动时使用
    for (const [i, t] of seq.entries()) { if (want() !== goal) return; if (this.ins.tier === goal && this.ins.geos[t]) continue; await this.ins.load(t, f => on?.((i + f) / seq.length)); this.env.key.shadow.needsUpdate = true; this.dirty(); }
    if (want() === goal && goal !== 'hi') this.ins.releaseTier('hi');
  }
  setQuality(id: QualityId) { const q = QUALITY[id]; this.pipe.setQuality(q); this.env.setShadow(q.shadow); this.env.reflect = q.reflect; this.dust.visible = id !== 'low'; this.pipe.adaptive = 1; this.dirty(); }
  switchEnv(id: EnvId) { this.snapshot(); this.env.use(id); this.env.grade(this.pipe); this.rig.farPlane = id === 'sky' ? 900 : 120; this.skyDirty = true; this.dirty(); }
  /** 截取当前画面，用于环境切换的交叉淡化。 */
  private snapshot() { if (this.cross) this.endCross(); const rt = new THREE.WebGLRenderTarget(this.pipe.w, this.pipe.h, { depthBuffer: false }); this.pipe.present(this.env.scene, this.rig.cam, rt); const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ transparent: true, depthTest: false, uniforms: { t: { value: rt.texture }, a: { value: 1 } }, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: 'uniform sampler2D t; uniform float a; varying vec2 v; void main(){ gl_FragColor=vec4(texture2D(t,v).rgb,a); }' })); m.frustumCulled = false; m.renderOrder = 999; this.overlay.add(m); this.cross = { rt, m, t: 0 }; }
  private endCross() { const c = this.cross; if (!c) return; this.overlay.remove(c.m); c.rt.dispose(); c.m.geometry.dispose(); (c.m.material as THREE.Material).dispose(); this.cross = null; }
  dirty() { this.pipe.invalidate(); }
  /** 仅需重新合成（悬停、选中等），场景本身没有变化。 */
  poke() { this.poked = true; }
  /** 转动时按 adaptive 降低分辨率保流畅，静止后恢复满分辨率累积。 */
  resize() {
    const w = window.innerWidth, h = window.innerHeight, q = this.pipe.q; let s = Math.min(window.devicePixelRatio || 1, q.maxDpr) * (this.still ? 1 : q.scale * this.pipe.adaptive); const px = w * h * s * s; if (px > q.maxPx) s *= Math.sqrt(q.maxPx / px);
    this.dpr = s; this.r.setPixelRatio(1); this.r.setSize(Math.round(w * s), Math.round(h * s), false); this.pipe.setSize(w * s, h * s); this.rig.resize(w, h); this.dirty(); this.poke();
  }
  start() { this.lastT = performance.now(); const loop = (t: number) => { requestAnimationFrame(loop); if (!this.hold) this.frame(t); }; requestAnimationFrame(loop); }
  frame(now: number) { const raw = Math.min((now - this.lastT) / 1000, .25); this.lastT = now; this.step(raw); }
  /** 单步：更新状态 → 若有变化则重新累积 → 呈现。 */
  step(raw: number) {
    const dt = Math.min(raw, .05); this.time += dt; let ch = false; if (raw > 0) this.fps += (1 / Math.max(raw, .001) - this.fps) * .06;
    this.rig.update(dt); ch = this.rig.moved || ch; if (this.ins.mech.moving) { this.ins.mech.step(dt); this.ins.apply(); this.env.key.shadow.needsUpdate = true; ch = true; }
    for (const p of this.plugins) if (p.update?.(dt, this.time)) ch = true; if (this.env.updateResearch(dt)) { this.env.grade(this.pipe); ch = true; }
    { const u = shared, a = { aged: [0, 0], verdigris: [.24, 0], polished: [-.42, 1] }[this.finish as 'aged']!, k = Math.min(1, dt * 3.2); for (const [q, v] of [[u.uPatina, a[0]], [u.uPolish, a[1]]] as const) if (Math.abs(q.value - v) > .002) { q.value += (v - q.value) * k; ch = true; } else q.value = v; }
    if (store.get('env') === 'sky' || this.skyDirty) { const c = this.env.celestial; if (c && (this.skyDirty || !this.clock.paused)) { if (store.get('env') === 'sky') { this.clock.tick(dt); this.acc += dt * Math.abs(this.clock.rate); const step = THREE.MathUtils.clamp(.35 * this.rig.persp.fov / this.pipe.h / .00417, .12, 5); if (this.skyDirty || this.clock.rate > 1 && !this.clock.paused) { c.update(this.clock); this.acc = 0; ch = true; } else if (this.acc > step) { c.update(this.clock); this.acc = 0; this.pipe.soften(); } } this.skyDirty = false; } }
    if (this.cross) { this.cross.t += dt / .9; (this.cross.m.material as THREE.ShaderMaterial).uniforms.a.value = 1 - Math.min(1, this.cross.t) ** 1.5; if (this.cross.t >= 1) this.endCross(); }
    if (ch) { this.dirty(); this.lastCh = this.time; }
    if (!this.fixedRes) { const st = this.time - this.lastCh > .3 && this.pipe.q.scale * this.pipe.adaptive < .97; if (st !== this.still) { this.still = st; this.resize(); } }
    this.render(); if (ch) this.adapt(raw);
  }
  render() {
    this.pipe.shift = this.rig.shift; const p = this.pipe, cam = this.rig.cam, n = p.count; p.time = this.time; this.r.info.reset(); const max = this.maxAccum || p.q.accum;
    if (n >= max) { const live = this.dust.visible && this.env.look.dust > 0 && !this.env.research; if (!this.poked && !this.cross && ++this.idleN % (live ? 2 : 6)) return; this.poked = false; }          // 已收敛：只为浮尘低频合成，省电降温
    if (n < max) { this.ins.lod(n > 0, this.rig.persp.position, p.h / (2 * Math.tan(this.rig.persp.fov * Math.PI / 360)), store.get('quality') === 'low'); this.ins.caps.sync(); shared.uFrame.value = n; const cl = this.env.celestial; if (cl?.stars) { cl.stars.material.uniforms.uPx.value = this.dpr; cl.stars.material.uniforms.uT.value = this.time; cl.stars.material.uniforms.uZoom.value = Math.max(1, 30 / this.rig.persp.fov); } this.env.jitter(n, p.q.accum); if (n === 0 || n % 3 === 0) this.env.renderMirror(cam, p.w, p.h, n); this.r.shadowMap.needsUpdate = this.env.key.shadow.needsUpdate; p.sample(this.env.scene, cam, max); }
    this.env.celestial?.overlay.position.copy(this.rig.persp.position);            // 天球无穷远：辅助线随观察者平移，避免视差
    p.present(this.env.scene, cam, null); Lines.bindDepth(this.overlay, p.depth, p.w, p.h, this.dpr);
    const d = this.dust.material.uniforms, on = this.env.look.dust * (1 - this.env.research); d.uI.value = on; d.uT.value = this.time; d.uLP.value.copy(this.env.key.position); d.uLD.value.copy(this.env.key.target.position).sub(this.env.key.position).normalize(); d.uCos.value = Math.cos(this.env.key.angle * .9);
    this.r.autoClear = false; this.r.setRenderTarget(null); this.r.render(this.overlay, cam); this.r.autoClear = true; this.frames++;
  }
  /** 自适应分辨率：持续低于目标帧率时逐级降低，空闲累积自动补足清晰度。 */
  private adapt(raw: number) { if (!store.get('autoQuality') || document.hidden || raw > .24) return; this.slow += raw > 1 / 27 ? 1 : raw < 1 / 50 ? -1 : 0; this.slow = Math.max(-240, this.slow); if (this.slow > 24 && this.pipe.adaptive > .55) { this.pipe.adaptive = Math.max(.55, this.pipe.adaptive * .85); this.slow = 0; this.resize(); } else if (this.slow <= -240 && this.pipe.adaptive < 1) { this.pipe.adaptive = Math.min(1, this.pipe.adaptive * 1.1); this.slow = 0; this.resize(); } }
  get dims() { return DIM; }
}
