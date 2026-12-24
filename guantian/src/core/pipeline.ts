import * as THREE from 'three';
/**
 * 渲染管线（线性 HDR，全程 16 位浮点）：
 *   场景(MSAA) → 屏幕空间环境遮蔽 → 体积光 → 时间累积 → 景深 → 泛光 → 描边/调色/ACES → 屏幕
 * 画面静止时逐帧抖动相机、光源与噪声并累积：抗锯齿、软阴影、遮蔽、体积光、半透明同时收敛到近离线质量，随后停止重绘以省电。
 */
const VS = /* glsl */`out vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }`;
const HEAD = /* glsl */`precision highp float; precision highp sampler2D; precision highp sampler2DShadow; in vec2 v; out vec4 o;`;
const pass = (fs: string, u: Record<string, THREE.IUniform>, extra: Partial<THREE.ShaderMaterialParameters> = {}) =>
  new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: 'precision highp float; in vec3 position; in vec2 uv; ' + VS, fragmentShader: HEAD + fs, uniforms: u, depthTest: false, depthWrite: false, ...extra });
const U = (x: any = null) => ({ value: x });
const REC = /* glsl */`
uniform sampler2D tDepth; uniform mat4 uInvP; uniform vec2 uRes;
vec3 vp(vec2 u, float d){ vec4 q=uInvP*vec4(vec3(u,d)*2.-1.,1.); return q.xyz/q.w; }
vec3 vpos(vec2 u){ return vp(u, texture(tDepth,u).r); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }`;

export interface QualityCfg { scale: number; msaa: number; ao: number; vol: number; bloom: boolean; accum: number; shadow: number; reflect: boolean; tier: 'lo' | 'mid' | 'hi'; maxDpr: number; /** 内部渲染像素上限，防止高分屏显存超限 */ maxPx: number }
export const QUALITY: Record<string, QualityCfg> = {
  low:    { scale: .8, msaa: 0, ao: 0, vol: 0,  bloom: false, accum: 10, shadow: 1024, reflect: false, tier: 'mid', maxDpr: 1.5, maxPx: 1.5e6 },
  medium: { scale: 1,  msaa: 2, ao: 6, vol: 0,  bloom: true,  accum: 20, shadow: 2048, reflect: false, tier: 'mid', maxDpr: 1.75, maxPx: 2.6e6 },
  high:   { scale: 1,  msaa: 4, ao: 10, vol: 18, bloom: true, accum: 40, shadow: 2048, reflect: true,  tier: 'hi',  maxDpr: 2, maxPx: 4.8e6 },
  ultra:  { scale: 1,  msaa: 4, ao: 16, vol: 30, bloom: true, accum: 72, shadow: 4096, reflect: true,  tier: 'hi',  maxDpr: 2.5, maxPx: 8.6e6 },
};
export interface Grade { exposure: number; contrast: number; saturation: number; vignette: number; bloom: number; lift: THREE.Color; gain: THREE.Color; ao: number; grain: number }

export class Pipeline {
  q = QUALITY.high; count = 0; w = 2; h = 2; adaptive = 1;
  private rt!: THREE.WebGLRenderTarget; private ao!: THREE.WebGLRenderTarget; private aoB!: THREE.WebGLRenderTarget; private vol!: THREE.WebGLRenderTarget;
  private acc: THREE.WebGLRenderTarget[] = []; private dofRT!: THREE.WebGLRenderTarget; private mask!: THREE.WebGLRenderTarget; private bl: THREE.WebGLRenderTarget[] = [];
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); private qs = new THREE.Scene(); private qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mAO; private mAOB; private mVol; private mAcc; private mDown; private mUp; private mDof; private mOut; maskMat;
  volLight: THREE.SpotLight | null = null; volStrength = 0; volColor = new THREE.Color(1, .82, .55);
  /** 画面重心偏移（占宽高比例），用于让位给面板。 */ shift: [number, number] = [0, 0]; dof = { on: false, focus: 3, aperture: .012 }; transparent = false; fade = 1;
  grade: Grade = { exposure: 1, contrast: 1.04, saturation: 1, vignette: .28, bloom: .05, lift: new THREE.Color(0, 0, 0), gain: new THREE.Color(1, 1, 1), ao: 1, grain: .012 };
  selected: THREE.Object3D[] = []; hovered: THREE.Object3D[] = []; time = 0;
  afterScene: ((n: number) => void) | null = null;

  constructor(public r: THREE.WebGLRenderer) {
    this.qs.add(this.quad); this.quad.frustumCulled = false;
    this.mAO = pass(REC + /* glsl */`uniform float uRad,uFrame,uMaxPx; uniform int uSteps; uniform float uProjY; uniform bool uOrtho;
      void main(){ float d=texture(tDepth,v).r; if(d>=.99999){ o=vec4(1.); return; } vec3 p=vp(v,d); vec2 e=1./uRes;
        vec3 l=vpos(v-vec2(e.x,0)),r=vpos(v+vec2(e.x,0)),b=vpos(v-vec2(0,e.y)),t=vpos(v+vec2(0,e.y));
        vec3 dx=abs(l.z-p.z)<abs(r.z-p.z)?p-l:r-p, dy=abs(b.z-p.z)<abs(t.z-p.z)?p-b:t-p; vec3 n=normalize(cross(dx,dy));
        float rad=clamp(-p.z*.075,.006,uRad); float px=clamp(rad*uProjY/(uOrtho?1.:-p.z)*.5,.002,uMaxPx);
        float a0=ign(gl_FragCoord.xy+uFrame*5.588)*3.14159, j=fract(ign(gl_FragCoord.yx+17.+uFrame*2.3)+uFrame*.618); float occ=0.; vec3 V=uOrtho?vec3(0,0,1):normalize(-p);
        const int S=2; for(int s=0;s<S;s++){ float a=a0+float(s)*3.14159/float(S); vec2 dir=vec2(cos(a),sin(a)); vec3 dv=vec3(dir,0.); vec3 ax=normalize(cross(dv,V)); vec3 T=cross(V,ax); vec3 pn=n-ax*dot(n,ax); float ln=length(pn)+1e-5; float g=atan(dot(pn,T),dot(pn,V));
          vec2 hz=vec2(-1.); for(int i=0;i<uSteps;i++){ float f=(float(i)+j)/float(uSteps); f*=f; f=max(f,1.5*e.y/px); vec2 q=dir*f*px*vec2(uRes.y/uRes.x,1.);
            vec3 A=vpos(v+q)-p, B=vpos(v-q)-p; float la=length(A), lb=length(B); float wa=clamp(1.-la/rad,0.,1.), wb=clamp(1.-lb/rad,0.,1.); hz.x=max(hz.x,mix(-1.,dot(A/la,V),sqrt(wa))); hz.y=max(hz.y,mix(-1.,dot(B/lb,V),sqrt(wb))); }
          float h1=acos(clamp(hz.x,-1.,1.)), h2=-acos(clamp(hz.y,-1.,1.)); h1=g+min(h1-g,1.5708); h2=g+max(h2-g,-1.5708); float sg=sin(g),cg=cos(g);
          occ+=ln*.25*((-cos(2.*h1-g)+cg+2.*h1*sg)+(-cos(2.*h2-g)+cg+2.*h2*sg)); }
        o=vec4(clamp(occ/float(S),0.,1.)); }`, { tDepth: U(), uInvP: U(new THREE.Matrix4()), uRes: U(new THREE.Vector2()), uRad: U(.32), uFrame: U(0), uMaxPx: U(.14), uSteps: U(6), uProjY: U(1), uOrtho: U(false) });
    this.mAOB = pass(REC + /* glsl */`uniform sampler2D tA; void main(){ float z=vpos(v).z, s=0., w=0.; vec2 e=1./uRes; for(int i=-2;i<=1;i++)for(int j=-2;j<=1;j++){ vec2 u=v+(vec2(i,j)+.5)*e; float q=exp(-abs(vpos(u).z-z)*60./max(.4,-z)); s+=texture(tA,u).r*q; w+=q; } o=vec4(s/max(w,1e-4)); }`, { tDepth: U(), uInvP: U(new THREE.Matrix4()), uRes: U(new THREE.Vector2()), tA: U() });
    this.mVol = pass(REC + /* glsl */`uniform sampler2DShadow tS; uniform mat4 uSM,uCamW; uniform vec3 uLP,uLD; uniform vec2 uCone; uniform int uN; uniform float uFrame; uniform vec3 uCam;
      float n3(vec3 p){ return .5+.5*sin(p.x*1.7+sin(p.y*1.3+p.z*.7)*1.6)*sin(p.y*1.1+sin(p.z*1.9)*1.2); }
      void main(){ float d=texture(tDepth,v).r; vec3 e=(uCamW*vec4(vp(v,min(d,.9999)),1.)).xyz, rd=e-uCam; float L=min(length(rd),14.); rd=normalize(rd); float dt=L/float(uN), t=dt*fract(ign(gl_FragCoord.xy)+uFrame*.61803); float s=0.;
        for(int i=0;i<uN;i++,t+=dt){ vec3 p=uCam+rd*t; vec3 l=p-uLP; float ld=length(l); float c=dot(l/ld,uLD); float k=smoothstep(uCone.x,uCone.y,c); if(k<=0.) continue; vec4 q=uSM*vec4(p,1.); q.xyz/=q.w; float sh=texture(tS,vec3(q.xy,q.z-.0006)); s+=k*sh*(.55+.45*n3(p*1.6))*dt*(12./(ld*ld+4.)); }
        float ph=.35+.65*pow(max(dot(rd,-uLD)*.5+.5,0.),2.); o=vec4(s*ph); }`, { tDepth: U(), uInvP: U(new THREE.Matrix4()), uRes: U(new THREE.Vector2()), tS: U(), uSM: U(new THREE.Matrix4()), uCamW: U(new THREE.Matrix4()), uLP: U(new THREE.Vector3()), uLD: U(new THREE.Vector3()), uCone: U(new THREE.Vector2()), uN: U(16), uFrame: U(0), uCam: U(new THREE.Vector3()) });
    this.mAcc = pass(REC + /* glsl */`uniform sampler2D tC,tA,tP,tV; uniform float uK,uAO,uVS; uniform vec3 uVC; uniform vec2 uHalf;
      float up(sampler2D t){ float z=vpos(v).z; vec2 g=v*uHalf-.5, f=fract(g), b=(floor(g)+.5)/uHalf, e=1./uHalf; float s=0.,w=0.; for(int i=0;i<2;i++)for(int j=0;j<2;j++){ vec2 u=b+vec2(i,j)*e; float q=(i==0?1.-f.x:f.x)*(j==0?1.-f.y:f.y)*(exp(-abs(vpos(u).z-z)*40./max(.4,-z))+.002); s+=texture(t,u).r*q; w+=q; } return s/w; }
      void main(){ vec4 c=texture(tC,v); c.rgb=min(max(c.rgb,0.),vec3(60.)); if(uAO>0.){ float a=mix(1.,up(tA),uAO*step(.001,c.a)); vec3 al=clamp(c.rgb,0.,1.)*.5; c.rgb*=max(vec3(a),((a*(2.04*al-.33)+(-4.79*al+.64))*a+(2.75*al+.69))*a); } if(uVS>0.) c.rgb+=uVC*up(tV)*uVS;
        if(any(isnan(c))) c=vec4(0,0,0,1); o=uK>=1.?c:mix(texture(tP,v),c,uK); }`, { tDepth: U(), uInvP: U(new THREE.Matrix4()), uRes: U(new THREE.Vector2()), tC: U(), tA: U(), tP: U(), tV: U(), uK: U(1), uAO: U(1), uVS: U(0), uVC: U(new THREE.Color()), uHalf: U(new THREE.Vector2()) });
    this.mDof = pass(REC + /* glsl */`uniform sampler2D tC; uniform float uFocus,uAp,uFrame; float coc(vec2 u){ float z=-vpos(u).z; return clamp(uAp*abs(z-uFocus)/max(z,.05),0.,.022); }
      void main(){ float c0=coc(v), z0=-vpos(v).z; vec4 s=texture(tC,v); float w=1.; float a=ign(gl_FragCoord.xy)*6.283; for(int i=1;i<34;i++){ float r=sqrt(float(i)/34.), t=float(i)*2.39996+a; vec2 q=vec2(cos(t),sin(t))*r; float mx=max(c0,.0015); vec2 u=v+q*vec2(uRes.y/uRes.x,1.)*.022*mix(mx/.022,1.,.35); float c=coc(u), z=-vpos(u).z; float k=smoothstep(r*.022*.85,r*.022*1.05+.0005,z>z0?min(c,c0*1.2):c); k=max(k,step(r*.022,c0*.98)*step(z0-.05,z)); s+=texture(tC,u)*k; w+=k; } o=s/w; }`, { tDepth: U(), uInvP: U(new THREE.Matrix4()), uRes: U(new THREE.Vector2()), tC: U(), uFocus: U(3), uAp: U(.01), uFrame: U(0) });
    this.mDown = pass(/* glsl */`uniform sampler2D tC; uniform vec2 e; uniform float uFirst; vec3 S(vec2 q){ vec3 c=texture(tC,v+q*e).rgb; if(uFirst>.5){ float l=max(c.r,max(c.g,c.b)); c*=1./(1.+l*.10); c*=smoothstep(.55,2.2,l); } return c; }
      void main(){ o=vec4((S(vec2(0))*4.+S(vec2(-1,-1))*2.+S(vec2(1,-1))*2.+S(vec2(-1,1))*2.+S(vec2(1,1))*2.+S(vec2(-2,0))+S(vec2(2,0))+S(vec2(0,-2))+S(vec2(0,2)))/16.,1.); }`, { tC: U(), e: U(new THREE.Vector2()), uFirst: U(0) });
    this.mUp = pass(/* glsl */`uniform sampler2D tC; uniform vec2 e; void main(){ vec3 s=vec3(0); for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++) s+=texture(tC,v+vec2(i,j)*e).rgb*float((2-abs(i))*(2-abs(j))); o=vec4(s/16.,1.); }`, { tC: U(), e: U(new THREE.Vector2()) }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    this.mOut = pass(/* glsl */`uniform sampler2D tC,tB,tM; uniform vec2 uRes; uniform float uExp,uCon,uSat,uVig,uBl,uGrain,uT,uFade,uSel; uniform bool uTr; uniform vec3 uLift,uGain;
      vec3 aces(vec3 c){ c=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777)*c; c=(c*(c+.0245786)-.000090537)/(c*(.983729*c+.4329510)+.238081); return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*c,0.,1.); }
      float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      void main(){ vec4 s=texture(tC,v); vec3 c=s.rgb; c+=texture(tB,v).rgb*uBl; c*=uExp*uGain; float g=length((v-.5)*vec2(uRes.x/max(uRes.x,uRes.y),uRes.y/max(uRes.x,uRes.y))); c*=1.-uVig*smoothstep(.22,.78,g);
        c=aces(c); float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,uSat); c=pow(max(c,0.),vec3(1./2.2)); c=(c-.5)*uCon+.5; c+=uLift*(1.-c);
        if(uSel>.5){ vec2 e=1.4/uRes; vec4 m=texture(tM,v); vec2 a=vec2(0); for(int i=0;i<12;i++){ float t=float(i)*.5236; vec2 q=vec2(cos(t),sin(t))*e; vec2 x=texture(tM,v+q*1.0).rg, y=texture(tM,v+q*3.2).rg; a.x=max(a.x,x.r); a.y+=y.r/12.; a.x=max(a.x,x.g*.55); a.y+=y.g*.35/12.; } float in_=max(m.r,m.g); float ed=a.x*(1.-in_); c=mix(c,vec3(.95,.78,.48),clamp(ed*.95,0.,1.)); c+=vec3(.76,.58,.32)*a.y*(1.-in_)*.35; }
        c+=(h(gl_FragCoord.xy+uT)-.5)*uGrain+(h(gl_FragCoord.yx*1.37+uT)-.5)/255.; c*=uFade; float al=uTr?clamp(s.a,0.,1.):1.; o=vec4(clamp(c,0.,1.)*(uTr?al:1.),al); }`, { tC: U(), tB: U(), tM: U(), uRes: U(new THREE.Vector2()), uExp: U(1), uCon: U(1), uSat: U(1), uVig: U(.3), uBl: U(.05), uGrain: U(.01), uT: U(0), uFade: U(1), uSel: U(0), uTr: U(false), uLift: U(new THREE.Color()), uGain: U(new THREE.Color(1, 1, 1)) });
    this.maskMat = new THREE.MeshBasicMaterial({ color: 0xff0000 });
    this.alloc();
  }
  private target(w: number, h: number, o: THREE.RenderTargetOptions = {}) { return new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, ...o }); }
  private free() { [this.rt, this.ao, this.aoB, this.vol, ...this.acc, this.dofRT, this.mask, ...this.bl].forEach(t => { if (t) { t.depthTexture?.dispose(); t.dispose(); } }); this.acc = []; this.bl = []; }
  private alloc() {
    this.free(); const { w, h } = this, hw = w >> 1, hh = h >> 1;
    const depth = new THREE.DepthTexture(w, h, THREE.UnsignedInt248Type); depth.format = THREE.DepthStencilFormat; depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.rt = this.target(w, h, { samples: this.q.msaa, depthBuffer: true, stencilBuffer: true, depthTexture: depth }); this.ao = this.target(hw, hh, { type: THREE.UnsignedByteType }); this.aoB = this.target(hw, hh, { type: THREE.UnsignedByteType }); this.vol = this.target(hw, hh);
    this.acc = [this.target(w, h), this.target(w, h)]; this.dofRT = this.target(2, 2); this.mask = this.target(hw, hh, { type: THREE.UnsignedByteType, depthBuffer: true });
    let a = w >> 1, b = h >> 1; for (let i = 0; i < 6 && a > 6 && b > 6; i++) { this.bl.push(this.target(a, b)); a >>= 1; b >>= 1; } this.count = 0;
  }
  setQuality(q: QualityCfg) { this.q = q; this.alloc(); }
  setSize(w: number, h: number) { w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h)); if (w === this.w && h === this.h) return; this.w = w; this.h = h; this.alloc(); }
  invalidate() { this.count = 0; }
  /** 微小变化（如实时星空缓移）：不清空累积，只让新采样逐步替换旧采样，画面不闪。 */
  soften(keep = 10) { this.count = Math.min(this.count, keep); }
  get converged() { return this.count >= this.q.accum; }
  private blit(m: THREE.RawShaderMaterial, t: THREE.WebGLRenderTarget | null) { this.quad.material = m; this.r.setRenderTarget(t); this.r.render(this.qs, this.qc); }
  get accumulated() { return this.acc[this.count & 1]; }
  get depth() { return this.rt.depthTexture!; }

  /** 渲染一次场景采样并累积。sample 从 0 起；返回当前累积数。 */
  sample(scene: THREE.Scene, cam: THREE.PerspectiveCamera | THREE.OrthographicCamera, maxN = this.q.accum) {
    const n = this.count; if (n >= maxN) return n; const r = this.r, { w, h } = this;
    const hx = (i: number, b: number) => { let f = 1, x = 0; while (i > 0) { f /= b; x += f * (i % b); i = Math.floor(i / b); } return x; };
    const jx = n ? hx(n, 2) - .5 : 0, jy = n ? hx(n, 3) - .5 : 0; const [ox, oy] = this.shift; cam.setViewOffset(w, h, ox * w + jx, oy * h + jy, w, h);
    r.setRenderTarget(this.rt); r.setClearColor(0x000000, 0); r.clear(); r.render(scene, cam);
    const inv = cam.projectionMatrixInverse, ortho = (cam as THREE.OrthographicCamera).isOrthographicCamera === true, set = (m: THREE.RawShaderMaterial, W = w, H = h) => { m.uniforms.tDepth.value = this.rt.depthTexture; m.uniforms.uInvP.value.copy(inv); m.uniforms.uRes.value.set(W, H); };
    const ao = this.q.ao > 0 && this.grade.ao > 0;
    if (ao) { const u = this.mAO.uniforms; set(this.mAO, w >> 1, h >> 1); u.uFrame.value = n; u.uSteps.value = n ? Math.max(4, this.q.ao >> 1) : this.q.ao >> 1; u.uProjY.value = cam.projectionMatrix.elements[5]; u.uOrtho.value = ortho; this.blit(this.mAO, this.ao); set(this.mAOB, w >> 1, h >> 1); this.mAOB.uniforms.tA.value = this.ao.texture; this.blit(this.mAOB, this.aoB); }
    const L = this.volLight, vol = this.q.vol > 0 && L && this.volStrength > 0 && L.shadow.map?.depthTexture && !ortho;
    if (vol) { const u = this.mVol.uniforms; set(this.mVol, w >> 1, h >> 1); u.tS.value = L!.shadow.map!.depthTexture; u.uSM.value.copy(L!.shadow.matrix); u.uCamW.value.copy(cam.matrixWorld); u.uLP.value.setFromMatrixPosition(L!.matrixWorld); u.uLD.value.setFromMatrixPosition(L!.target.matrixWorld).sub(u.uLP.value).normalize(); u.uCone.value.set(Math.cos(L!.angle * .62), Math.cos(L!.angle * .30)); u.uN.value = this.q.vol; u.uFrame.value = n; u.uCam.value.setFromMatrixPosition(cam.matrixWorld); this.blit(this.mVol, this.vol); }
    { const u = this.mAcc.uniforms; set(this.mAcc); u.tC.value = this.rt.texture; u.tA.value = this.aoB.texture; u.tV.value = this.vol.texture; u.tP.value = this.acc[n & 1].texture; u.uK.value = 1 / (n + 1); u.uAO.value = ao ? this.grade.ao : 0; u.uVS.value = vol ? this.volStrength : 0; u.uVC.value.copy(this.volColor); u.uHalf.value.set(w >> 1, h >> 1); this.blit(this.mAcc, this.acc[(n + 1) & 1]); }
    cam.setViewOffset(w, h, ox * w, oy * h, w, h); this.count = n + 1; return this.count;
  }
  private renderMask(scene: THREE.Scene, cam: THREE.Camera) {
    const on = this.selected.length + this.hovered.length > 0; this.mOut.uniforms.uSel.value = on ? 1 : 0; if (!on) return; const r = this.r;
    const bg = scene.background, env = scene.environment; scene.background = null; r.setRenderTarget(this.mask); r.setClearColor(0, 0); r.clear(); const au = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
    const draw = (list: THREE.Object3D[], c: number) => { this.maskMat.color.setHex(c); for (const o of list) { const m = o as THREE.Mesh; if (!m.isMesh) continue; this.maskMat.side = THREE.DoubleSide; const keep = m.material; m.material = this.maskMat; const s = tmpScene; const p = m.parent!; void p; s.children = [m]; s.matrixWorldAutoUpdate = false; const f = r.autoClear; r.autoClear = false; r.render(s, cam); r.autoClear = f; s.children = []; m.material = keep; } };
    draw(this.hovered, 0x00ff00); draw(this.selected, 0xff0000); scene.background = bg; scene.environment = env; r.shadowMap.autoUpdate = au;
  }
  /** 输出到屏幕或目标。 */
  present(scene: THREE.Scene, cam: THREE.PerspectiveCamera | THREE.OrthographicCamera, out: THREE.WebGLRenderTarget | null = null) {
    const { w, h, grade: g } = this; let src = this.acc[this.count & 1].texture; this.renderMask(scene, cam);
    if (this.dof.on) { if (this.dofRT.width !== w || this.dofRT.height !== h) this.dofRT.setSize(w, h); const u = this.mDof.uniforms; u.tDepth.value = this.rt.depthTexture; u.uInvP.value.copy(cam.projectionMatrixInverse); u.uRes.value.set(w, h); u.tC.value = src; u.uFocus.value = this.dof.focus; u.uAp.value = this.dof.aperture; this.blit(this.mDof, this.dofRT); src = this.dofRT.texture; }
    const bloom = this.q.bloom && g.bloom > 0 && this.bl.length > 1;
    if (bloom) { let t = src, a = w, b = h; this.bl.forEach((k, i) => { this.mDown.uniforms.tC.value = t; this.mDown.uniforms.e.value.set(1 / a, 1 / b); this.mDown.uniforms.uFirst.value = i ? 0 : 1; this.blit(this.mDown, k); t = k.texture; a = k.width; b = k.height; }); const ac = this.r.autoClear; this.r.autoClear = false; for (let i = this.bl.length - 1; i > 0; i--) { this.mUp.uniforms.tC.value = this.bl[i].texture; this.mUp.uniforms.e.value.set(1 / this.bl[i].width, 1 / this.bl[i].height); this.blit(this.mUp, this.bl[i - 1]); } this.r.autoClear = ac; }
    const u = this.mOut.uniforms; u.tC.value = src; u.tB.value = this.bl[0]?.texture ?? null; u.tM.value = this.mask.texture; u.uRes.value.set(w, h); u.uExp.value = g.exposure; u.uCon.value = g.contrast; u.uSat.value = g.saturation; u.uVig.value = this.transparent ? 0 : g.vignette; u.uBl.value = bloom && !this.transparent ? g.bloom : 0; u.uGrain.value = this.transparent ? 0 : g.grain; u.uT.value = this.time % 10; u.uFade.value = this.fade; u.uTr.value = this.transparent; u.uLift.value.copy(g.lift); u.uGain.value.copy(g.gain);
    this.r.setClearColor(0, this.transparent ? 0 : 1); this.blit(this.mOut, out);
  }
}
const tmpScene = new THREE.Scene();
