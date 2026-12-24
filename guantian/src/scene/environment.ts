import * as THREE from 'three';
import { store, type EnvId } from '../core/state';
import type { Pipeline } from '../core/pipeline';
import { buildHall, mirror, starChart, noiseTex } from './hall';
import { buildTerrace, Celestial, type SkyData } from './sky';
import { Lines } from './overlay';
import { shared } from '../materials/bronze';
import { SHADOW_LAYER, type Instrument } from '../models/instrument';
/** 环境管理：场景组、灯光、环境反射（由发光面板房间实时烘成 PMREM）、地面倒影与调色。 */
interface Look { key: [number, number, number]; keyI: number; keyC: number; angle: number; pen: number; rim: [number, number, number]; rimI: number; rimC: number; rim2: [number, number, number]; rim2I: number; rim2C: number; fill: number; env: number; vol: number; volC: number; exp: number; con: number; sat: number; vig: number; bloom: number; lift: [number, number, number]; gain: [number, number, number]; ao: number; dust: number }
const LOOK: Record<EnvId, Look> = {
  hall: { key: [-2.6, 7.7, 2.9], keyI: 1080, keyC: 0xffe4c4, angle: .46, pen: .75, rim: [3.4, 5.2, -4.6], rimI: 260, rimC: 0xd2dade, rim2: [4.8, 3.4, 3.6], rim2I: 78, rim2C: 0xf6dcc0, fill: .10, env: 1.20, vol: .13, volC: 0xffd7a2, exp: 1.22, con: 1.09, sat: 1.10, vig: .42, bloom: .055, lift: [.010, .010, .013], gain: [1.01, 1, .98], ao: 1, dust: 1 },
  sky: { key: [3.8, 7.6, 3.8], keyI: 640, keyC: 0xc3d5ee, angle: .55, pen: .9, rim: [-4.4, 4.6, -4.6], rimI: 260, rimC: 0x86a8d6, rim2: [4.6, 1.6, -3.2], rim2I: 34, rim2C: 0xe8cfae, fill: 0, env: .95, vol: 0, volC: 0xffffff, exp: 1.34, con: 1.05, sat: 1.02, vig: .30, bloom: .07, lift: [.006, .008, .014], gain: [.97, 1, 1.05], ao: 1, dust: 0 },
  lab: { key: [-3.6, 7.0, 4.4], keyI: 560, keyC: 0xfff6ea, angle: .62, pen: 1, rim: [4.2, 4.8, -4.2], rimI: 240, rimC: 0xf2f6ff, rim2: [4.6, 2.6, 4.2], rim2I: 130, rim2C: 0xffffff, fill: .06, env: .98, vol: 0, volC: 0xffffff, exp: .96, con: 1.05, sat: 1.06, vig: .16, bloom: .02, lift: [.004, .004, .004], gain: [1, 1, 1], ao: .85, dust: 0 },
};
function envRoom(id: EnvId): THREE.Scene {
  const s = new THREE.Scene(), box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number, i: number, rx = 0, ry = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i) })); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); s.add(m); };
  const shell = (c: number, i: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(20, 14, 20), new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: new THREE.Color(c).multiplyScalar(i) })); m.position.y = 3; s.add(m); };
  if (id === 'hall') { shell(0x3a3028, .42); box(3.6, .1, 3.6, 0, 9.4, 0, 0xffdfb0, 17); box(20, .1, 20, 0, -3.8, 0, 0x4a3a28, .30); for (const [x, z] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) for (const k of [.42, 1]) box(.7, 9, .7, x * 7.4 * k, 1, z * 7.4, 0x1a100b, .25); box(.2, 4.6, 2.4, -9.4, 2.6, 3.0, 0xffcf98, 6.0); box(.2, 4.0, 1.2, -9.4, 2.4, -4.4, 0xffc890, 2.6); box(.2, 5.0, 2.0, 9.4, 2.8, -3.4, 0xc3cfd6, 3.6); box(2.8, 3.8, .2, 3.6, 2.4, -9.4, 0xb8c6d0, 2.2); box(2.6, 3.6, .2, -3.4, 2.4, 9.4, 0xffdcb0, 2.2); box(1.1, 4, .2, 4.4, 2.4, 9.4, 0xffe6c4, 2.8); box(7, 1.6, .2, 0, 7.4, 9.0, 0xffe2bd, 1.7); }
  else if (id === 'sky') { shell(0x0b1420, .55); box(20, .1, 20, 0, -3.8, 0, 0x1a2026, .5); box(8, .1, 8, 2.5, 9.6, 2, 0xa9c4ea, 2.6); box(.2, 4, 5, 9.6, 5, 2.5, 0xa8c6f0, 4.2); box(5, 3, .2, -4, 4, -9.6, 0x7fa4d8, 3.4); box(.2, 1.4, 2.4, 9.6, -1, -5, 0xffa866, 1.0); box(3, 5, .2, 5.5, 4, 9.6, 0xc4d6f2, 1.8); }
  else { shell(0xd8dadc, .34); box(20, .1, 20, 0, -3.8, 0, 0x9a9a98, .5); box(9, .1, 5, 0, 9.4, 0, 0xffffff, 6.5); box(.2, 6, 6, -9.4, 4, 2, 0xffffff, 4.2); box(.2, 6, 3, 9.4, 4, -2, 0xffffff, 3.4); box(5, 5, .2, 2, 4, 9.4, 0xffffff, 2.0); box(6, 4, .2, 0, 4, -9.4, 0xffffff, 1.6); box(.5, 9, .3, 5.6, 3, 9.2, 0x202020, .2); box(.3, 9, .5, -9.2, 3, -4.6, 0x202020, .2); }
  return s;
}
export class Environment {
  scene = new THREE.Scene(); key = new THREE.SpotLight(0xffffff, 1); rim = new THREE.SpotLight(0xffffff, 1); rim2 = new THREE.SpotLight(0xffffff, 1); hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 0); probe = new THREE.SpotLight(0xfff0dc, 0, 0, .5, 1, 2);
  groups: Partial<Record<EnvId, THREE.Group>> = {}; hallFloor: THREE.Mesh | null = null; celestial: Celestial | null = null; labGrid = new Lines(400, { width: 1, hidden: .0, opacity: .55 }); cur: EnvId = 'hall'; look = { ...LOOK.hall }; research = 0; private researchTo = 0;
  private pm: THREE.PMREMGenerator; private maps = new Map<EnvId, THREE.Texture>(); private mirRT: THREE.WebGLRenderTarget; private mirCam = new THREE.PerspectiveCamera(); reflect = true; private base = new THREE.Vector3(); keyScale = 1;
  constructor(private r: THREE.WebGLRenderer, private ins: Instrument) {
    this.pm = new THREE.PMREMGenerator(r); const t = new THREE.Vector3(0, 1.45, 0); for (const l of [this.key, this.rim, this.rim2]) { l.target.position.copy(t); l.decay = 2; this.scene.add(l, l.target); } this.scene.add(this.hemi, this.probe, this.probe.target);
    this.key.castShadow = true; Object.assign(this.key.shadow, { bias: -.00035, normalBias: .011, radius: 1.7 }); this.key.shadow.camera.near = 2; this.key.shadow.camera.far = 16; this.key.shadow.autoUpdate = false; this.key.shadow.camera.layers.set(SHADOW_LAYER); this.scene.add(ins.root);
    this.mirRT = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); mirror.tex.value = this.mirRT.texture;
  }
  envMap(id: EnvId) { let m = this.maps.get(id); if (!m) { const s = envRoom(id); m = this.pm.fromScene(s, .012, .1, 40).texture; s.traverse(o => { const q = o as THREE.Mesh; q.geometry?.dispose(); (q.material as THREE.Material)?.dispose(); }); this.maps.set(id, m); } return m; }
  init(noise: THREE.Texture) { noiseTex.value = noise; }
  setSky(d: SkyData, bin: ArrayBuffer, mw: THREE.Texture) { this.celestial = new Celestial(d, bin, mw); this.celestial.group.visible = false; this.scene.add(this.celestial.group); }
  private build(id: EnvId): THREE.Group {
    if (id === 'hall') { const h = buildHall(this.celestial ? starChart(this.celestial.data, 1536) : null); this.hallFloor = h.floor; return h.group; }
    if (id === 'sky') return buildTerrace();
    const G = new THREE.Group(); G.name = 'lab'; const f = new THREE.Mesh(new THREE.CircleGeometry(16, 96).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.lights, {}]), lights: true, vertexShader: `#include <common>\n#include <shadowmap_pars_vertex>\nvarying vec3 w; void main(){ vec3 objectNormal=vec3(0,1,0); vec3 transformedNormal=normalMatrix*objectNormal; vec4 worldPosition=modelMatrix*vec4(position,1.); w=worldPosition.xyz; gl_Position=projectionMatrix*viewMatrix*worldPosition;\n#include <shadowmap_vertex>\n}`, fragmentShader: /* glsl */`#include <common>\n#include <packing>\n#include <lights_pars_begin>\n#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>\nvarying vec3 w; float g(vec2 p,float s,float t){ vec2 q=abs(fract(p/s-.5)-.5)*s, f=fwidth(p); vec2 a=1.-smoothstep(vec2(t),vec2(t)+f*1.2,q); return max(a.x,a.y)*clamp(s*.18/max(f.x,f.y),0.,1.); }
      void main(){ float r=length(w.xz); vec3 bg=vec3(.043,.049,.052); vec3 c=mix(vec3(.150,.160,.165),bg,smoothstep(.8,9.5,r)); float k=smoothstep(9.,1.5,r); c+=vec3(.20,.21,.21)*g(w.xz,1.,.004)*k*.55+vec3(.16,.17,.17)*g(w.xz,.1,.0012)*k*.20*smoothstep(5.5,1.,r); float sh=getShadowMask(); c*=mix(.42,1.,sh); c*=mix(.55,1.,smoothstep(.0,1.7,max(abs(w.x),abs(w.z)))); gl_FragColor=vec4(c,1.); }` }));
    f.name = 'labfloor'; f.receiveShadow = true; G.add(f); const d = new THREE.Mesh(new THREE.SphereGeometry(60, 48, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying vec3 d; void main(){ float h=normalize(d).y; vec3 c=mix(vec3(.043,.049,.052),vec3(.105,.114,.118),exp(-pow((h-.16)*3.4,2.))); gl_FragColor=vec4(c,1.); }' })); G.add(d); return G;
  }
  /** 预先建好某个环境（隐藏），使首次切换不卡顿。 */
  prepare(id: EnvId): THREE.Group { this.envMap(id); if (!this.groups[id]) { const g = this.groups[id] = this.build(id); g.traverse(o => { if (o.castShadow) o.layers.enable(SHADOW_LAYER); }); g.visible = false; this.scene.add(g); } return this.groups[id]!; }
  use(id: EnvId) {
    this.prepare(id);
    for (const k in this.groups) this.groups[k as EnvId]!.visible = k === id; if (this.celestial) this.celestial.group.visible = id === 'sky'; this.cur = id; this.scene.environment = this.envMap(id); this.look = structuredClone(LOOK[id]); this.applyLook();
  }
  setResearch(on: boolean) { this.researchTo = on ? 1 : 0; }
  updateResearch(dt: number) { const o = this.research; if (Math.abs(o - this.researchTo) < .002) { if (o === this.researchTo) return false; this.research = this.researchTo; } else this.research += (this.researchTo - o) * Math.min(1, dt * 4); this.applyLook(); return true; }
  private keyDir = new THREE.Vector3();
  applyLook() {
    const L = this.look, q = this.research, b = store.get('envBrightness'); const sph = new THREE.Spherical().setFromVector3(this.keyDir.set(...L.key).sub(this.key.target.position)); sph.theta += store.get('keyAzimuth') * Math.PI / 180; sph.phi = THREE.MathUtils.clamp(sph.phi - store.get('keyElevation') * Math.PI / 180, .05, 1.5); this.base.setFromSpherical(sph).add(this.key.target.position); this.key.position.copy(this.base);
    const mix = THREE.MathUtils.lerp; this.key.intensity = L.keyI * b * mix(1, .72, q) * this.keyScale; this.key.color.set(L.keyC); this.key.angle = L.angle; this.key.penumbra = L.pen; this.key.shadow.intensity = mix(1, .55, q); this.rim.position.set(...L.rim); this.rim.intensity = L.rimI * b; this.rim.color.set(L.rimC); this.rim2.position.set(...L.rim2); this.rim2.intensity = L.rim2I * b * mix(1, 1.6, q); this.rim2.color.set(L.rim2C); for (const l of [this.rim, this.rim2]) { l.angle = .62; l.penumbra = 1; }
    this.hemi.intensity = L.fill + q * .55; this.scene.environmentIntensity = L.env * b * mix(1, 1.7, q); shared.uResearch.value = q; const c = this.groups.hall?.userData.chart as THREE.MeshStandardMaterial | undefined; if (c) c.emissiveIntensity = .16 * b * (1 - q * .6);
    this.key.shadow.needsUpdate = true;
  }
  grade(p: Pipeline) { const L = this.look, q = this.research, m = THREE.MathUtils.lerp, g = p.grade; g.exposure = L.exp; g.contrast = L.con; g.saturation = L.sat; g.vignette = m(L.vig, .12, q); g.bloom = m(L.bloom, .012, q); g.lift.setRGB(...L.lift); g.gain.setRGB(...L.gain); g.ao = L.ao; p.volLight = this.key; p.volStrength = L.vol * (1 - q * .85) * store.get('envBrightness') * this.keyScale; p.volColor.set(L.volC); }
  /** 光源抖动：静止累积时得到面光源软阴影。 */
  jitter(n: number, q: number) { if (n === 0) { this.key.position.copy(this.base); return; } const a = n * 2.399963, r = Math.sqrt((n % q) / q) * (this.cur === 'lab' ? .42 : .20); this.key.position.set(this.base.x + Math.cos(a) * r, this.base.y, this.base.z + Math.sin(a) * r); this.key.shadow.needsUpdate = true; }
  renderMirror(cam: THREE.PerspectiveCamera | THREE.OrthographicCamera, w: number, h: number, n: number) {
    const on = this.reflect && this.cur === 'hall' && !(cam as THREE.OrthographicCamera).isOrthographicCamera && cam.getWorldPosition(new THREE.Vector3()).y > .02 && this.hallFloor; mirror.on.value = on ? 1 : 0; mirror.frame.value = n; if (!on) return;
    const pc = cam as THREE.PerspectiveCamera, m = this.mirCam, sw = Math.min(1024, w >> 1), sh = Math.min(1024, h >> 1); if (this.mirRT.width !== sw || this.mirRT.height !== sh) this.mirRT.setSize(sw, sh);
    const p = pc.getWorldPosition(new THREE.Vector3()), d = pc.getWorldDirection(new THREE.Vector3()), u = new THREE.Vector3(0, 1, 0).applyQuaternion(pc.quaternion); m.position.set(p.x, -p.y, p.z); m.up.set(-u.x, u.y, -u.z).normalize(); m.up.set(u.x, -u.y, u.z).negate(); m.lookAt(p.x + d.x, -(p.y + d.y), p.z + d.z); m.fov = pc.fov; m.aspect = pc.aspect; m.near = .05; m.far = 40; if (pc.view) m.setViewOffset(1, 1, pc.view.offsetX / pc.view.fullWidth, -pc.view.offsetY / pc.view.fullHeight, 1, 1); m.updateMatrixWorld(); mirror.vp.value.multiplyMatrices(m.projectionMatrix, m.matrixWorldInverse);
    this.hallFloor!.visible = false; this.ins.caps.show(false); mirror.on.value = 0; const lo = this.ins.geos.lo, keep = this.ins.nodes.map(q => q.mesh.geometry); if (lo) for (const q of this.ins.nodes) q.mesh.geometry = lo.get(q.def.mesh)!; const rt = this.r.getRenderTarget(); this.r.setRenderTarget(this.mirRT); this.r.clear(); this.r.render(this.scene, m); this.r.setRenderTarget(rt); this.ins.nodes.forEach((q, i) => { q.mesh.geometry = keep[i]; }); this.hallFloor!.visible = true; this.ins.caps.show(true); mirror.on.value = 1;
  }
  setShadow(size: number) { if (this.key.shadow.mapSize.x !== size) { this.key.shadow.mapSize.set(size, size); this.key.shadow.map?.dispose(); (this.key.shadow as { map: unknown }).map = null; this.key.shadow.needsUpdate = true; } }
}
export { LOOK };
