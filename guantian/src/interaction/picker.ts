import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { App } from '../core/app';
import type { PNode } from '../models/instrument';
import { shared } from '../materials/bronze';
export interface Hit { node: PNode; point: THREE.Vector3; normal: THREE.Vector3; dist: number }
/** 射线拾取：平时用低模 BVH（毫秒级），测量时对命中零件改用当前精模求真实几何交点。 */
export class Picker {
  private lo = new Map<string, MeshBVH>(); private fine = new WeakMap<THREE.BufferGeometry, MeshBVH>(); private rc = new THREE.Raycaster();
  constructor(private app: App) {}
  private tree(name: string) { let t = this.lo.get(name); if (!t) { const g = this.app.ins.geos.lo?.get(name); if (!g) return null; const c = new THREE.BufferGeometry(); c.setAttribute('position', g.getAttribute('position')); c.setIndex(g.getIndex()!.clone()); this.lo.set(name, t = new MeshBVH(c)); } return t; }
  warm() { for (const n of this.app.ins.nodes) this.tree(n.def.mesh); }
  ray(x: number, y: number) { const w = this.app.rig.w, h = this.app.rig.h; const cam = this.app.rig.cam; this.rc.setFromCamera(new THREE.Vector2(x / w * 2 - 1, 1 - y / h * 2), cam as THREE.PerspectiveCamera); return this.rc.ray; }
  pick(x: number, y: number, precise = false): Hit | null { return this.cast(this.ray(x, y), precise); }
  cast(ray: THREE.Ray, precise = false): Hit | null {
    const ins = this.app.ins, inv = new THREE.Matrix4(), r = new THREE.Ray(); let best: Hit | null = null; const cl = shared.uClip.value;
    const test = (n: PNode, t: MeshBVH) => { inv.copy(n.mesh.matrixWorld).invert(); r.copy(ray).applyMatrix4(inv); const hits = t.raycast(r, THREE.DoubleSide); let q: Hit | null = null; for (const h of hits) { const p = h.point.clone().applyMatrix4(n.mesh.matrixWorld); if (ins.section && (!ins.sectionPart || n.part.id === ins.sectionPart) && p.x * cl.x + p.y * cl.y + p.z * cl.z - cl.w > 0) continue; const d = p.distanceTo(ray.origin); if (!q || d < q.dist) q = { node: n, point: p, normal: h.face!.normal.clone().transformDirection(n.mesh.matrixWorld), dist: d }; } return q; };
    for (const n of ins.nodes) { if (!n.obj.visible || n.opacity < .35 || !n.mesh.geometry.boundingSphere) continue; const s = n.mesh.geometry.boundingSphere.clone().applyMatrix4(n.mesh.matrixWorld); if (!ray.intersectsSphere(s) && s.distanceToPoint(ray.origin) > 0) continue; const t = this.tree(n.def.mesh); if (!t) continue; const h = test(n, t); if (h && (!best || h.dist < best.dist)) best = h; }
    if (best && precise) { const g = ins.geos[ins.tier]?.get(best.node.def.mesh) ?? best.node.mesh.geometry; let t = this.fine.get(g); if (!t) { const c = new THREE.BufferGeometry(); c.setAttribute('position', g.getAttribute('position')); c.setIndex(g.getIndex()!.clone()); this.fine.set(g, t = new MeshBVH(c)); } best = test(best.node, t) ?? best; }
    return best;
  }
}
