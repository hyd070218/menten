import * as THREE from 'three';
/** 屏幕空间定宽线（带深度感知：被实体遮挡的部分淡出为虚影）。用于轴线、辅助线、测量、星官连线。 */
export class Lines extends THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> {
  private a: THREE.InstancedBufferAttribute; private b: THREE.InstancedBufferAttribute; private c: THREE.InstancedBufferAttribute; private n = 0;
  constructor(public cap: number, o: { width?: number; dash?: number; hidden?: number; opacity?: number; fadeHorizon?: boolean } = {}) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (k: number) => { const q = new THREE.InstancedBufferAttribute(new Float32Array(cap * k), k); q.setUsage(THREE.DynamicDrawUsage); return q; }; const a = mk(3), b = mk(3), c = mk(4); g.setAttribute('iA', a); g.setAttribute('iB', b); g.setAttribute('iC', c); g.instanceCount = 0;
    super(g, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { tDepth: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uW: { value: o.width ?? 1.5 }, uDash: { value: o.dash ?? 0 }, uHid: { value: o.hidden ?? .18 }, uOp: { value: o.opacity ?? 1 }, uPx: { value: 1 }, uHor: { value: o.fadeHorizon ? 1 : 0 } },
      vertexShader: /* glsl */`attribute vec3 iA,iB; attribute vec4 iC; uniform vec2 uRes; uniform float uW,uPx; varying vec4 vC; varying float vS; varying float vE; varying float vY; varying float vL;
        void main(){ vec4 a=modelViewMatrix*vec4(iA,1.), b=modelViewMatrix*vec4(iB,1.); if(projectionMatrix[3][3]<.5){ float nz=-.002; if(a.z>nz&&b.z>nz){ gl_Position=vec4(2,2,2,1); return; } if(a.z>nz) a=mix(a,b,(a.z-nz)/(a.z-b.z)); if(b.z>nz) b=mix(b,a,(b.z-nz)/(b.z-a.z)); }
          vec4 A=projectionMatrix*a,B=projectionMatrix*b; vec2 p=A.xy/A.w*uRes*.5,q=B.xy/B.w*uRes*.5; vec2 d=q-p; float l=length(d); d=l>1e-4?d/l:vec2(1,0); float w=uW*uPx*.5+.75; vec4 P=position.x<.5?A:B; P.xy+=(vec2(-d.y,d.x)*position.y*w)/uRes*2.*P.w; gl_Position=P; vC=iC; vL=distance(iA,iB); vS=position.x*vL; vE=position.y*w; vY=(modelMatrix*vec4(mix(iA,iB,position.x),1.)).y; }`,
      fragmentShader: /* glsl */`uniform sampler2D tDepth; uniform vec2 uRes; uniform float uW,uDash,uHid,uOp,uPx,uHor; varying vec4 vC; varying float vS,vE,vY,vL;
        void main(){ float w=uW*uPx*.5; float a=1.-smoothstep(w-.6,w+.7,abs(vE)); if(uDash>0.){ float f=fract(vS/uDash); a*=smoothstep(0.,.08,f)*(1.-smoothstep(.55,.63,f)); } float d=texture2D(tDepth,gl_FragCoord.xy/uRes).r; float h=step(d,gl_FragCoord.z-.00002); a*=mix(1.,uHid,h); if(uHor>.5) a*=smoothstep(-.5,3.5,vY); a*=vC.a*uOp; if(a<.004) discard; gl_FragColor=vec4(vC.rgb,a); }` }));
    this.a = a; this.b = b; this.c = c; this.frustumCulled = false;
  }
  clearLines() { this.n = 0; return this; }
  seg(p: THREE.Vector3Like, q: THREE.Vector3Like, col: THREE.Color, al = 1) { if (this.n >= this.cap) return this; const i = this.n++; this.a.setXYZ(i, p.x, p.y, p.z); this.b.setXYZ(i, q.x, q.y, q.z); this.c.setXYZW(i, col.r, col.g, col.b, al); return this; }
  commit() { this.geometry.instanceCount = this.n; this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true; return this; }
  circle(c: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, r: number, col: THREE.Color, al = 1, a0 = 0, a1 = Math.PI * 2, seg = 96) { let p = new THREE.Vector3().copy(c).addScaledVector(u, r * Math.cos(a0)).addScaledVector(v, r * Math.sin(a0)); for (let i = 1; i <= seg; i++) { const t = a0 + (a1 - a0) * i / seg, q = new THREE.Vector3().copy(c).addScaledVector(u, r * Math.cos(t)).addScaledVector(v, r * Math.sin(t)); this.seg(p, q, col, al); p = q; } return this; }
  set opacity(v: number) { this.material.uniforms.uOp.value = v; }
  static bindDepth(root: THREE.Object3D, depth: THREE.Texture, w: number, h: number, px: number) { root.traverse(o => { const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined; if (m?.uniforms?.tDepth) { m.uniforms.tDepth.value = depth; m.uniforms.uRes.value.set(w, h); if (m.uniforms.uPx) m.uniforms.uPx.value = px; } }); }
}
/** 空气浮尘：累积画面之上每帧绘制，只在光束内发亮。 */
export class Dust extends THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  constructor(n = 420) {
    const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), s = new Float32Array(n * 2); for (let i = 0; i < n; i++) { p[i * 3] = (Math.random() - .5) * 6.4; p[i * 3 + 1] = Math.random() * 5; p[i * 3 + 2] = (Math.random() - .5) * 6.4; s[i * 2] = Math.random(); s[i * 2 + 1] = Math.random() * 6.28; } g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('s', new THREE.BufferAttribute(s, 2));
    super(g, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { tDepth: { value: null }, uRes: { value: new THREE.Vector2() }, uPx: { value: 1 }, uT: { value: 0 }, uLP: { value: new THREE.Vector3() }, uLD: { value: new THREE.Vector3() }, uCos: { value: .9 }, uI: { value: 1 }, uC: { value: new THREE.Color(1, .86, .62) } },
      vertexShader: /* glsl */`attribute vec2 s; uniform float uT,uPx,uCos,uI; uniform vec3 uLP,uLD; varying float vA; void main(){ vec3 p=position; float t=uT*.018*(.4+s.x); p.x+=sin(uT*.07*(.5+s.x)+s.y)*.35; p.z+=cos(uT*.06*(.6+s.x)+s.y*1.7)*.35; p.y=mod(p.y-t+sin(uT*.1+s.y)*.12,5.); vec3 l=normalize(p-uLP); float k=smoothstep(uCos-.012,uCos+.02,dot(l,uLD)); vec4 mv=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; float z=-mv.z; float sz=(.7+s.x*1.5)*uPx*min(3.2/max(z,.3),3.); gl_PointSize=max(sz,1.); vA=k*uI*(.10+.35*s.x*s.x)*(.6+.4*sin(uT*.8*s.x+s.y))*smoothstep(.15,.6,z)*min(sz,1.)*smoothstep(0.,.4,p.y); }`,
      fragmentShader: /* glsl */`uniform sampler2D tDepth; uniform vec2 uRes; uniform vec3 uC; varying float vA; void main(){ if(texture2D(tDepth,gl_FragCoord.xy/uRes).r<gl_FragCoord.z) discard; float r=length(gl_PointCoord-.5)*2.; float a=vA*(1.-smoothstep(.2,1.,r)); gl_FragColor=vec4(uC*a,a); }` }));
    this.frustumCulled = false;
  }
}
