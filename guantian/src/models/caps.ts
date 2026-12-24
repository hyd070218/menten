import * as THREE from 'three';
import type { Instrument, PNode } from './instrument';
import { shared } from '../materials/bronze';
/**
 * 剖切封口（模板计数法）。对每个零件：背面 +1、正面 −1，计数不为零处即剖切面位于该零件实体之内，
 * 再以剖切平面本身绘制剖面线。只有真正被切开的实体才会封口，深度也与剖切面严格一致。
 */
const VS = 'varying vec3 w; void main(){ vec4 q=modelMatrix*vec4(position,1.); w=q.xyz; gl_Position=projectionMatrix*viewMatrix*q; }';
const FS = 'uniform vec4 uClip; varying vec3 w; void main(){ if(dot(uClip.xyz,w)-uClip.w>0.) discard; gl_FragColor=vec4(0.); }';
const cnt = (side: THREE.Side, op: THREE.StencilOp) => new THREE.ShaderMaterial({ uniforms: { uClip: shared.uClip }, vertexShader: VS, fragmentShader: FS, side, colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op });
const BACK = cnt(THREE.BackSide, THREE.IncrementWrapStencilOp), FRONT = cnt(THREE.FrontSide, THREE.DecrementWrapStencilOp);
export class Caps {
  group = new THREE.Group(); private items: { nodes: PNode[]; a: THREE.Mesh[]; quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; part: string }[] = []; private built = false; private on = false;
  constructor(private ins: Instrument) { this.group.name = 'caps'; }
  private build() {
    this.built = true; const g = new THREE.PlaneGeometry(14, 14); let k = 0;
    for (const [part, nodes] of this.ins.byPart) {
      const order = 2000 + k++ * 2, a: THREE.Mesh[] = []; for (const n of nodes) for (const m of [BACK, FRONT]) { const q = new THREE.Mesh(n.mesh.geometry, m); q.matrixAutoUpdate = false; q.matrix.copy(n.mesh.matrix); q.renderOrder = order; q.userData.node = n; n.obj.add(q); a.push(q); }
      const u = nodes[0].mat.userData.u, mat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc, stencilFail: THREE.ZeroStencilOp, stencilZFail: THREE.ZeroStencilOp, stencilZPass: THREE.ZeroStencilOp, uniforms: { uCapScale: shared.uCapScale, uMasks: shared.uMasks, uFrame: shared.uFrame, uClip: shared.uClip, pHatch: u.pHatch, pCap: u.pCap, pOpacity: u.pOpacity, pGlow: u.pGlow }, vertexShader: VS,
        fragmentShader: /* glsl */`uniform float uCapScale,pHatch,pOpacity,pGlow,uFrame; uniform vec3 pCap; uniform vec4 uClip; uniform sampler2D uMasks; varying vec3 w; float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }
          void main(){ if(pOpacity<.999 && ign(gl_FragCoord.xy+uFrame*5.588238)>pOpacity) discard; vec3 n=uClip.xyz, ax=normalize(abs(n.y)<.9?cross(n,vec3(0,1,0)):cross(n,vec3(1,0,0))), ay=cross(n,ax); vec2 g=vec2(dot(w,ax),dot(w,ay)); float h=(g.x*cos(pHatch)+g.y*sin(pHatch))*uCapScale, fw=fwidth(h); float ln=1.-smoothstep(.07,.07+max(fw*1.2,.001),abs(fract(h)-.5)); ln=mix(ln,.13,smoothstep(.35,.8,fw)); vec4 t=texture2D(uMasks,g*2.3); vec3 c=pCap*(.86+.28*t.r)*(1.+.12*(t.b-.3)); c=mix(c,c*.30,ln*.85); c+=vec3(1.,.74,.36)*pGlow*.18; gl_FragColor=vec4(c*.56,1.); }` });
      const quad = new THREE.Mesh(g, mat); quad.renderOrder = order + 1; quad.frustumCulled = false; quad.onAfterRender = r => r.clearStencil(); this.group.add(quad); this.items.push({ nodes, a, quad, part });
    }
  }
  /** 提前建好封口网格（隐藏），供着色器预编译。 */
  prepare() { if (!this.built) this.build(); this.show(true); return this.group; }
  set(on: boolean) { if (on && !this.built) this.build(); this.on = on; this.show(true); }
  /** 倒影通道没有模板缓冲，期间须隐藏。 */
  show(v: boolean) { if (!this.built) return; this.group.visible = this.on && v; for (const i of this.items) { const act = this.on && v && (!this.ins.sectionPart || this.ins.sectionPart === i.part) && i.nodes.some(n => n.obj.visible); i.quad.visible = act; for (const m of i.a) m.visible = act; } }
  /** 每次重绘前：同步几何档位与剖切面位置。 */
  sync() { if (!this.on) return; const c = shared.uClip.value, n = new THREE.Vector3(c.x, c.y, c.z), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n), o = new THREE.Vector3(0, 1.8, 0); const p = o.addScaledVector(n, c.w - n.dot(o)); for (const i of this.items) { i.quad.position.copy(p); i.quad.quaternion.copy(q); for (const m of i.a) m.geometry = (m.userData.node as PNode).mesh.geometry; } this.show(true); }
}
