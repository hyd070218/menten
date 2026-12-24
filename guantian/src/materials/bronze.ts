import * as THREE from 'three';
/**
 * 古铜材质。
 * 物理分层：深褐氧化铜基底 → 棱边与手触处磨亮 → 凹处、朝天面与积水流痕生出铜绿 → 刻槽积尘。
 * 遮罩来自建模阶段逐顶点烘焙：R 环境遮蔽，G 凹槽，B 凸棱磨损；细节由三平面贴图补足。
 * 同一着色器还负责：剖切（背面即封口，附剖面线）、随机透明（无须排序，静止时累积收敛）、选中微光。
 */
export const shared = {
  uMasks: { value: null as THREE.Texture | null }, uDetailN: { value: null as THREE.Texture | null },
  uFrame: { value: 0 }, uPatina: { value: 0 }, uPolish: { value: 0 }, uResearch: { value: 0 }, uDust: { value: 1 },
  uClip: { value: new THREE.Vector4(1, 0, 0, 0) }, uClipCam: { value: new THREE.Vector3() }, uCapScale: { value: 1 }, uMicro: { value: 0 },
};
export interface BronzeOpts { seed?: number; patina?: number; rough?: number; tone?: THREE.Color; hatch?: number; capColor?: THREE.Color; scale?: number; sculpt?: boolean }

const VERT_PARS = /* glsl */`
attribute vec4 aMask; varying vec4 vMask; varying vec3 vOP; varying vec3 vON; varying vec3 vWP;`;
const FRAG_PARS = /* glsl */`
varying vec4 vMask; varying vec3 vOP; varying vec3 vON; varying vec3 vWP;
uniform sampler2D uMasks, uDetailN; uniform float uFrame, uPatina, uPolish, uResearch, uDust, uMicro;
uniform float pSeed, pPatina, pRough, pOpacity, pGlow, pScale, pSculpt; uniform vec3 pTone, pGlowColor; uniform mat3 normalMatrix;
#ifdef SECTION
uniform vec4 uClip; uniform float uCapScale; uniform float pClipOn, pHatch; uniform vec3 pCap; uniform mat4 projectionMatrix;
#endif
vec3 gRough; float gAO; float gCav;
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }
vec4 tri(sampler2D t, vec3 p, vec3 w){ return texture2D(t,p.zy)*w.x+texture2D(t,p.xz)*w.y+texture2D(t,p.xy)*w.z; }
vec3 triN(vec3 p, vec3 w, vec3 n, float k){                       // whiteout 混合的三平面法线，返回物体空间扰动法线
  vec3 a=texture2D(uDetailN,p.zy).xyz*2.-1., b=texture2D(uDetailN,p.xz).xyz*2.-1., c=texture2D(uDetailN,p.xy).xyz*2.-1.;
  a.xy*=k; b.xy*=k; c.xy*=k;
  return normalize(vec3(0.,a.y,a.x)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(c.x,c.y,0.)*w.z+n);
}`;

export function makeBronze(o: BronzeOpts = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: .5 });
  const u = {
    pSeed: { value: o.seed ?? Math.random() * 7 }, pPatina: { value: o.patina ?? 0 }, pRough: { value: o.rough ?? 0 }, pOpacity: { value: 1 }, pGlow: { value: 0 }, pScale: { value: o.scale ?? 1 }, pSculpt: { value: o.sculpt ? 1 : 0 },
    pTone: { value: o.tone ?? new THREE.Color(1, 1, 1) }, pGlowColor: { value: new THREE.Color(1.0, .74, .36) }, pClipOn: { value: 1 }, pHatch: { value: o.hatch ?? .785 }, pCap: { value: o.capColor ?? new THREE.Color(.60, .40, .20) },
  };
  m.userData.u = u; m.defines = { ...(m.defines ?? {}) };
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, shared, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>' + VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMask=aMask; vOP=position; vON=normal; vWP=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>' + FRAG_PARS)
      .replace('#include <clipping_planes_fragment>', /* glsl */`
#ifdef SECTION
  gl_FragDepth = gl_FragCoord.z;
  if(pClipOn>.5){
    if(dot(uClip.xyz,vWP)-uClip.w>0.) discard;
    if(!gl_FrontFacing){                                              // 看见背面 = 视线穿过剖切口进入实体：在剖切面上绘制封口
      vec3 rd = isOrthographic ? -vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]) : normalize(vWP-cameraPosition);
      float dn=dot(uClip.xyz,rd); if(abs(dn)<1e-5) discard;
      float t=(dot(uClip.xyz,vWP)-uClip.w)/dn; vec3 q=vWP-rd*t;
      vec4 cp=projectionMatrix*viewMatrix*vec4(q,1.); gl_FragDepth=clamp(cp.z/cp.w*.5+.5,0.,1.);
      vec3 ax=normalize(abs(uClip.y)<.9?cross(uClip.xyz,vec3(0,1,0)):cross(uClip.xyz,vec3(1,0,0))), ay=cross(uClip.xyz,ax);
      vec2 g=vec2(dot(q,ax),dot(q,ay)); float a=pHatch; float h=(g.x*cos(a)+g.y*sin(a))*uCapScale; float fw=fwidth(h);
      float ln=1.-smoothstep(.07,.07+max(fw*1.2,.001),abs(fract(h)-.5)); ln=mix(ln,.13,smoothstep(.35,.8,fw));
      vec4 tx=tri(uMasks,q*2.3+pSeed,vec3(.3333)); vec3 c=pCap*(.86+.28*tx.r)*(1.+.12*(tx.b-.3));
      c=mix(c,c*.30,ln*.85); c+=pGlowColor*pGlow*.18;
      if(pOpacity<.999 && ign(gl_FragCoord.xy+uFrame*5.588238)>pOpacity) discard;
      gl_FragColor=vec4(c*.52,1.); return;
    }
  }
#endif
  if(pOpacity<.999 && ign(gl_FragCoord.xy+uFrame*5.588238)>pOpacity) discard;`)
      .replace('#include <map_fragment>', /* glsl */`
  vec3 oN=normalize(vON); vec3 tw=pow(abs(oN),vec3(5.)); tw/=tw.x+tw.y+tw.z;
  vec3 oP=(vOP+pSeed)*pScale;
  float dist=length(vViewPosition);
  vec4 mA=tri(uMasks,oP*1.15,tw), mB=tri(uMasks,oP*4.7+.37,tw); vec4 mC=tri(uMasks,oP*19.,tw);
  float near=1.-smoothstep(.35,2.2,dist);
  gAO=vMask.r; gCav=vMask.g; float wear=vMask.b;
  vec3 wN=inverseTransformDirection(normalize(vNormal),viewMatrix);
  // —— 磨亮 ——
  float rub=clamp(wear*(1.25-.75*mB.r)+ (mB.b*.55+mC.b*.35*near)*.35*gCav, 0., 1.);
  rub=smoothstep(.18,.92,rub+uPolish*.85*gCav*(.6+.4*mA.r));
  // —— 铜绿：凹处、遮蔽处、朝天积水面更厚；磨亮处更薄 ——
  float field=mA.r*.66+mB.r*.34;
  float expo=(1.-gCav)*.42+smoothstep(.0,.9,1.-gAO)*.30+max(wN.y,0.)*.12+(mA.a-.5)*.16-wear*.5;
  float drive=.555+(field-.5)*.60+expo+pPatina+uPatina;
  float pat=smoothstep(.66,.98,drive+(mB.r-.5)*.10); float film=smoothstep(.34,.80,drive);
  pat*=1.-rub*.85; film*=1.-rub*.7;
  // —— 积尘 ——
  float dust=smoothstep(.45,1.,(1.-gCav)*.85+(1.-gAO)*.30+mB.a*.22+max(wN.y,0.)*.10-.12)*uDust*(1.-rub);
  // —— 颜色（线性空间） ——
  vec3 cBase=mix(vec3(.100,.070,.044),vec3(.186,.129,.080),mB.r*.55+mA.a*.45)*pTone;
  vec3 cFilm=mix(vec3(.072,.069,.050),vec3(.098,.108,.084),mB.a);
  vec3 cRub=mix(vec3(.530,.375,.205),vec3(.660,.490,.290),mB.a);
  vec3 cPat=mix(vec3(.052,.092,.077),vec3(.158,.238,.198),smoothstep(.25,.85,mB.r*.55+mC.r*.45)); cPat=mix(cPat,vec3(.235,.300,.258),smoothstep(.72,1.,mB.a)*.30);
  vec3 alb=mix(cBase,cFilm,film*.70); alb=mix(alb,cPat,pat*.86); alb=mix(alb,cRub,rub*(.80-.25*pat));
  alb=mix(alb,vec3(.052,.043,.031),dust*.72); alb*=1.-.35*mC.g*near;
  diffuseColor.rgb=alb;
  float metal=mix(.96,.80,film*.5); metal=mix(metal,.16,pat*.92); metal=mix(metal,.98,rub*.8); metal=mix(metal,.05,dust*.8);
  float ro=.46+.12*(mB.r-.5)+.10*(mB.a-.5)+pRough; ro=mix(ro,.60,film*.4); ro=mix(ro,.84,pat*.9); ro=mix(ro,.27+.10*mC.b,rub*.85); ro=mix(ro,.94,dust*.85);
  ro+=mC.g*.18*near-mB.b*.10*(1.-pat); ro=clamp(ro,.17,1.);`)
      .replace('float roughnessFactor = roughness;', '').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = ro;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
      .replace('#include <normal_fragment_maps>', /* glsl */`
  { float k1=mix(.20,.42,pat)*(1.-.6*rub), k2=mix(.16,.55,max(pat,pSculpt*.5))*near*(1.-.45*rub);
    vec3 nn=triN(oP*2.6,tw,oN,k1); nn=triN(oP*15.,tw,nn,k2); nn=mix(nn,triN(oP*46.,tw,nn,.35),uMicro);
    vec3 pn=normalize(normalMatrix*nn);
    #ifdef DOUBLE_SIDED
    pn*=faceDirection;
    #endif
    vec3 dn=fwidth(pn); roughnessFactor=sqrt(clamp(roughnessFactor*roughnessFactor+min(dot(dn,dn)*.32,.16),0.,1.)); normal=pn; }`)
      .replace('#include <aomap_fragment>', /* glsl */`
  { float occ=mix(gAO,1.,uResearch*.45); float ao=clamp(occ*mix(.35,1.,gCav),0.,1.); reflectedLight.indirectDiffuse*=computeMultiBounceOcclusion(ao,material.diffuseContribution+.02);
    float nv=saturate(dot(geometryNormal,geometryViewDir)); float so=computeSpecularOcclusion(nv,ao,material.roughness); reflectedLight.indirectSpecular*=so*mix(.55,1.,smoothstep(.0,.75,ao));
    reflectedLight.directSpecular*=mix(.30,1.,gCav); reflectedLight.directDiffuse*=mix(.55,1.,gCav);
    float fr=pow(1.-nv,2.6); totalEmissiveRadiance+=pGlowColor*pGlow*(.035+.42*fr); }`);
  };
  m.customProgramCacheKey = () => 'bronze' + (m.defines!.SECTION !== undefined ? 'S' : '');
  return m;
}
export function setSection(m: THREE.MeshStandardMaterial, on: boolean) {
  const has = m.defines!.SECTION !== undefined; if (has === on) return;
  if (on) m.defines!.SECTION = ''; else delete m.defines!.SECTION; m.side = on ? THREE.DoubleSide : THREE.FrontSide; m.needsUpdate = true;
}
