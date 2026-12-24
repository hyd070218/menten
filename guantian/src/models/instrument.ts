import * as THREE from 'three';
import { NODES, POLAR, CENTER, PHI, loadTier, type NodeDef, type Tier } from './loader';
import { makeBronze, setSection } from '../materials/bronze';
import { PARTS, PART_BY_ID, type Part, type SysId } from '../data/parts';
import { Caps } from './caps';
import { Mechanism } from '../mechanics/kinematics';
/** 分解规则：每个节点在各层级上的位移（在其所属坐标系内，随关节一起转动）。 */
type Step = [stage: number, x: number, y: number, z: number];
const NEP = [-Math.sin(.41286), Math.cos(.41286), 0];
export const SYS_SHIFT: Record<'liuhe' | 'sanchen' | 'siyou', number> = { liuhe: 0, sanchen: 1.82, siyou: 3.42 };   // 第二层：沿极轴依次抽出
export const LIFT = .92;                                                                                              // 第一层：球体整体上升
function steps(id: string): Step[] {
  const s = id.includes('.s') && /\.(s)$/.test(id) ? -1 : 1;
  if (/^support\.dragon/.test(id) || /^support\.rock/.test(id)) { const k = id.slice(-2), x = k[1] === 'e' ? 1 : -1, z = k[0] === 's' ? 1 : -1; return id.includes('rock') ? [[0, x * .62, 0, z * .62]] : [[0, x * .62, 0, z * .62], [2, 0, .34, 0]]; }
  if (/^mountain/.test(id)) { const k = { xun: [1, 1], kun: [-1, 1], gen: [1, -1], qian: [-1, -1] }[id.split('.')[1]]!; return [[0, k[0] * .75, 0, k[1] * .75]]; }
  if (/^base\.(relief|spout|scroll)/.test(id)) { const m = /\.(c?)([senw])([ab]?)$/.exec(id)!, d = { s: [0, 1], e: [1, 0], n: [0, -1], w: [-1, 0] }[m[2]]!; const a = id.includes('relief') ? .30 : id.includes('spout') ? .52 : m[1] ? .10 : -.12; return [[2, 0, .36, 0], [3, d[0] * a, id.includes('scroll') ? .16 : 0, d[1] * a]]; }
  switch (id) {
    case 'base.frame': return [[2, 0, .36, 0]];
    case 'support.ao': return [[2, 0, .52, 0]]; case 'support.column': return [[0, 0, .05, 0], [2, 0, .74, 0]]; case 'support.saddle': return [[0, 0, .32, 0], [2, 0, .72, 0]];
    case 'liuhe.horizon': return [[2, 0, .62, 0]]; case 'liuhe.meridian.e': return [[2, .46, 0, 0]]; case 'liuhe.meridian.w': return [[2, -.46, 0, 0]]; case 'liuhe.equator': return [[2, 0, -.60, 0]];
    case 'liuhe.pins': return [[3, 0, 0, 0]];
    case 'sanchen.solstitial.a': return [[2, 0, 0, .40]]; case 'sanchen.solstitial.b': return [[2, 0, 0, -.40]]; case 'sanchen.equinoctial': return [[2, .52, 0, 0]]; case 'sanchen.equator': return [[2, 0, -.50, 0]];
    case 'sanchen.ecliptic.a': return [[2, NEP[0] * .52, NEP[1] * .52, 0]]; case 'sanchen.ecliptic.b': return [[2, NEP[0] * .34, NEP[1] * .34, 0]];
    case 'siyou.ring.a': return [[2, .40, 0, 0]]; case 'siyou.ring.b': return [[2, -.40, 0, 0]]; case 'siyou.plate.a': return [[2, .16, 0, 0]]; case 'siyou.plate.b': return [[2, -.16, 0, 0]]; case 'siyou.trunnion': return [[3, 0, 0, 0]];
  }
  if (id.startsWith('liuhe.bearing')) return [[2, 0, s * .16, 0], [3, 0, s * .10, 0]];
  if (id.startsWith('sanchen.hub')) return [[2, 0, s * .16, 0], [3, 0, s * .16, 0]];
  if (id.startsWith('siyou.shaft')) return [[2, 0, s * .14, 0], [3, 0, s * .16, 0]];
  if (id.startsWith('siyou.wedge')) return [[2, 0, s * .14, 0], [3, 0, s * .34, 0]];
  return [];
}
export interface PNode { def: NodeDef; part: Part; obj: THREE.Object3D; mesh: THREE.Mesh; shadow: THREE.Mesh; steps: Step[]; home: THREE.Vector3; mat: THREE.MeshStandardMaterial; joint: 'sanchen' | 'siyou' | 'tube' | null; opacity: number; visible: boolean }
const ease = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * t * (t * (6 * t - 15) + 10); };
export const SHADOW_LAYER = 1; const SHADOW_MAT = new THREE.MeshBasicMaterial();
export const SCULPT = /^(support|mountain|base\.(relief|spout|scroll|foot))/;

export class Instrument {
  root = new THREE.Group(); mech = new Mechanism(); nodes: PNode[] = []; byPart = new Map<string, PNode[]>();
  private sys: Record<'liuhe' | 'sanchen' | 'siyou', THREE.Group> = { liuhe: new THREE.Group(), sanchen: new THREE.Group(), siyou: new THREE.Group() };
  private lift = new THREE.Group(); private polar = new THREE.Group(); private world = new THREE.Group(); jSan = new THREE.Group(); jSi = new THREE.Group(); jTube = new THREE.Group();
  geos: Partial<Record<Tier, Map<string, THREE.BufferGeometry>>> = {}; tier: Tier = 'lo'; explode = 0; local: Record<string, number> = { support: 0, liuhe: 0, sanchen: 0, siyou: 0 };
  hidden = new Set<string>(); private fade = new Map<PNode, number>(); caps = new Caps(this); section = false; sectionPart: string | null = null; version = 0;
  constructor() {
    this.root.name = 'instrument'; this.polar.matrixAutoUpdate = false; this.polar.matrix.copy(POLAR); this.world.position.copy(CENTER);
    this.root.add(this.lift, this.caps.group); this.lift.add(this.world, this.polar); this.polar.add(this.sys.liuhe, this.sys.sanchen, this.sys.siyou); this.sys.sanchen.add(this.jSan); this.sys.siyou.add(this.jSi); this.jSi.add(this.jTube);
    const H: Record<string, number> = { liuhe: .785, sanchen: 2.356, siyou: .35, support: 1.15, base: 1.92 };
    NODES.forEach((d, i) => {
      const part = PARTS.find(p => p.nodes.test(d.id)); if (!part) throw new Error('零件库缺少节点 ' + d.id);
      const mir = i % 5, mat = makeBronze({ seed: (i * 1.713) % 6, scale: 1, sculpt: SCULPT.test(d.id), hatch: H[part.sys] + (mir * .41), patina: SCULPT.test(d.id) ? .035 : part.sys === 'liuhe' ? .03 : part.sys === 'siyou' ? -.07 : -.02, rough: part.sys === 'siyou' ? -.05 : 0, tone: new THREE.Color().setRGB(1 + ((i * 37) % 11 - 5) * .010, 1 + ((i * 23) % 9 - 4) * .007, 1), capColor: { liuhe: new THREE.Color(.62, .40, .19), sanchen: new THREE.Color(.70, .50, .24), siyou: new THREE.Color(.80, .62, .33), support: new THREE.Color(.50, .33, .18), base: new THREE.Color(.44, .30, .18) }[part.sys].clone().multiplyScalar(1 - mir * .05) });
      const mesh = new THREE.Mesh(undefined, mat); mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.matrix.fromArray(d.matrix); const shadow = new THREE.Mesh(undefined, SHADOW_MAT); shadow.castShadow = true; shadow.layers.set(SHADOW_LAYER); shadow.matrixAutoUpdate = false; shadow.matrix.copy(mesh.matrix); const obj = new THREE.Group(); obj.name = d.id; obj.add(mesh, shadow);
      const joint = d.id === 'siyou.tube' ? 'tube' : part.sys === 'sanchen' ? 'sanchen' : part.sys === 'siyou' ? 'siyou' : null; const n: PNode = { def: d, part, obj, mesh, shadow, steps: steps(d.id), home: new THREE.Vector3(), mat, joint, opacity: 1, visible: true }; mesh.userData.node = n;
      (d.group === 'ground' ? this.root : d.group === 'world' ? this.world : joint === 'tube' ? this.jTube : joint === 'siyou' ? this.jSi : joint === 'sanchen' ? this.jSan : this.sys.liuhe).add(obj); this.nodes.push(n); (this.byPart.get(part.id) ?? this.byPart.set(part.id, []).get(part.id)!).push(n);
    });
    this.apply();
  }
  async load(t: Tier, p?: (f: number) => void) { if (!this.geos[t]) this.geos[t] = await loadTier(t, p); this.useTier(t); }
  useTier(t: Tier) { const g = this.geos[t]; if (!g) return; this.tier = t; for (const n of this.nodes) { n.mesh.geometry = g.get(n.def.mesh)!; if (this.geos.lo) n.shadow.geometry = this.geos.lo.get(n.def.mesh)!; } this.version++; }
  /** 运动中按每米所占像素选用精度；静止累积时（still）一律使用当前最高档。 */
  lod(still: boolean, cam: THREE.Vector3, pxPerRad: number, econ = false) {
    const top = this.geos[this.tier]; if (!top) return; const c = new THREE.Vector3(); for (const n of this.nodes) { const g = top.get(n.def.mesh)!; let pick = g; if ((!still || econ) && this.tier !== 'lo') { const s = g.boundingSphere!; c.copy(s.center).applyMatrix4(n.mesh.matrixWorld); const ppm = pxPerRad / Math.max(c.distanceTo(cam) - s.radius * .8, .02); const t: Tier = ppm > 900 ? this.tier : ppm > (econ ? 210 : 165) ? (this.geos.mid ? 'mid' : this.tier) : 'lo'; pick = this.geos[t]?.get(n.def.mesh) ?? g; } if (n.mesh.geometry !== pick) n.mesh.geometry = pick; }
  }
  /** 后台取得中档几何，供运动时使用；失败不影响使用。 */
  async preload(t: Tier) { if (this.geos[t]) return; try { const g = await loadTier(t); this.geos[t] = g; } catch { /* 忽略 */ } }
  releaseTier(t: Tier) { if (t === this.tier) return; this.geos[t]?.forEach(g => g.dispose()); delete this.geos[t]; }
  /** 由关节角与分解量更新全部变换。分解在关节局部坐标内进行，因此复原后与分解前的机械姿态严格一致。 */
  apply() {
    const j = this.mech.joints, D = Math.PI / 180; this.jSan.rotation.y = -j.sanchen.angle * D; this.jSi.rotation.y = -j.siyou.angle * D; this.jTube.rotation.x = j.tube.angle * D;
    const s = this.explode * 4; this.lift.position.y = LIFT * ease(s); for (const k of ['liuhe', 'sanchen', 'siyou'] as const) this.sys[k].position.y = SYS_SHIFT[k] * ease(s - 1);
    for (const n of this.nodes) {
      const loc = this.local[n.part.sys === 'base' ? 'support' : n.part.sys] * 2; let x = 0, y = 0, z = 0;
      for (const [st, a, b, c] of n.steps) { const e = st >= 2 ? Math.max(ease(s - st), ease(loc - (st - 2))) : ease(s - st); x += a * e; y += b * e; z += c * e; }
      n.obj.position.set(x, y, z);
    }
    this.root.updateMatrixWorld(true);
  }
  get exploded() { return this.explode > 0 || Object.values(this.local).some(v => v > 0); }
  meshesOf(id: string | null): THREE.Mesh[] { return id ? (this.byPart.get(id) ?? []).filter(n => n.obj.visible).map(n => n.mesh) : []; }
  /** 可见性、透明度（随机透明）逐帧平滑过渡。返回是否仍在变化。 */
  updateFade(dt: number, want: (n: PNode) => number): boolean {
    let ch = false; for (const n of this.nodes) { const t = this.hidden.has(n.part.id) ? 0 : want(n); let o = this.fade.get(n) ?? 1; if (Math.abs(o - t) > .002) { o += (t - o) * Math.min(1, dt * 9); if (Math.abs(o - t) < .01) o = t; ch = true; } this.fade.set(n, o); n.opacity = o; const u = n.mat.userData.u; if (u.pOpacity.value !== o) { u.pOpacity.value = o; ch = true; } const v = o > .015; if (n.obj.visible !== v) { n.obj.visible = v; ch = true; } n.shadow.castShadow = o > .5; }
    return ch;
  }
  setSection(on: boolean, part: string | null = null) { this.section = on; this.sectionPart = part; for (const n of this.nodes) { setSection(n.mat, on); n.mat.userData.u.pClipOn.value = !part || n.part.id === part ? 1 : 0; } this.caps.set(on); }
  pickables() { return this.nodes.filter(n => n.obj.visible && n.opacity > .35).map(n => n.mesh); }
  /** 零件当前世界包围盒。 */
  bounds(id: string | null, out = new THREE.Box3()): THREE.Box3 { out.makeEmpty(); const b = new THREE.Box3(); for (const n of id ? this.byPart.get(id) ?? [] : this.nodes.filter(n => n.obj.visible && n.part.sys !== 'base' || n.def.id === 'base.frame')) { if (!n.mesh.geometry?.boundingBox) continue; b.copy(n.mesh.geometry.boundingBox).applyMatrix4(n.mesh.matrixWorld); out.union(b); } return out; }
  sysOf(id: SysId) { return PARTS.filter(p => p.sys === id); }
  polarAxis(out = new THREE.Vector3()) { return out.set(0, Math.sin(PHI), -Math.cos(PHI)); }
  crossAxis(out = new THREE.Vector3()) { return out.set(1, 0, 0).applyQuaternion(this.jSi.getWorldQuaternion(new THREE.Quaternion())); }
  /** 仪心（含分解位移）。 */
  pivot(sys: 'liuhe' | 'sanchen' | 'siyou', out = new THREE.Vector3()) { return this.sys[sys].getWorldPosition(out); }
  sightLine() { const o = this.jTube.getWorldPosition(new THREE.Vector3()), d = new THREE.Vector3(0, 1, 0).applyQuaternion(this.jTube.getWorldQuaternion(new THREE.Quaternion())); return { o, d }; }
}
export { PART_BY_ID };
