import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
/** 皇家观象台：方形殿宇，殿心天井落光，石质地面，北壁悬石刻天文图。全部几何与贴图均为程序化生成。 */
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const noiseTex = { value: null as THREE.Texture | null };
export const mirror = { tex: { value: null as THREE.Texture | null }, vp: { value: new THREE.Matrix4() }, on: { value: 0 }, frame: { value: 0 } };

export function stoneMaterial(o: { tile?: number; reflect?: boolean; color?: number; rough?: number; ao?: boolean } = {}) {
  const m = new THREE.MeshStandardMaterial({ color: o.color ?? 0x3a3a38, roughness: o.rough ?? .62, metalness: 0 });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, o.reflect ? { tMir: mirror.tex, uMirVP: mirror.vp, uMirOn: mirror.on } : {}, { tN: noiseTex, uFr: mirror.frame, uTile: { value: o.tile ?? 0 }, uAoOn: { value: o.ao ? 1 : 0 } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vWN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz; vWN=normalize(mat3(modelMatrix)*normal);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', /* glsl */`#include <common>
      varying vec3 vW; varying vec3 vWN; uniform sampler2D tN; uniform float uFr,uTile,uAoOn;
      #ifdef REFLECT
      uniform sampler2D tMir; uniform mat4 uMirVP; uniform float uMirOn;
      #endif
      float gJ; vec4 gN;
      vec4 T3(vec3 p){ vec3 w=pow(abs(vWN),vec3(4.)); w/=w.x+w.y+w.z; return texture2D(tN,p.zy)*w.x+texture2D(tN,p.xz)*w.y+texture2D(tN,p.xy)*w.z; }
      float hs(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5); } float ig(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }`)
      .replace('#include <map_fragment>', /* glsl */`gN=T3(vW*.21); vec4 n2=T3(vW*1.3+.3), n3=T3(vW*4.7); gJ=0.; vec2 id=vec2(0.);
        if(uTile>0.){ vec2 g=vW.xz/uTile; id=floor(g); vec2 f=abs(fract(g)-.5)*uTile; float e=uTile*.5-max(f.x,f.y); float fw=fwidth(vW.x)+fwidth(vW.z); gJ=(1.-smoothstep(.0025,.0055+fw*.7,e))*smoothstep(.05,.008,fw); }
        float tone=.72+.40*gN.r+.22*(n2.r-.5)+.14*(n3.g-.5)+(hs(id)-.5)*.16; diffuseColor.rgb*=tone; diffuseColor.rgb*=1.-.35*gN.a*n2.a; diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*.30,gJ);
        if(uAoOn>.5){ float r=max(abs(vW.x),abs(vW.z)); float fo=1.; for(int i=0;i<5;i++){ vec2 c=i==4?vec2(0.):vec2(i<2?1.08:-1.08,(i==0||i==2)?1.08:-1.08); vec2 q=abs(vW.xz-c)-.25; float d=length(max(q,0.)); fo*=mix(.28,1.,smoothstep(0.,.42,d)); } fo*=mix(.62,1.,smoothstep(1.0,1.9,r)); for(int i=0;i<4;i++){ vec2 c=vec2(i<2?1.95:-1.95,(i==0||i==2)?1.95:-1.95); vec2 q=abs(vW.xz-c)-.27; fo*=mix(.42,1.,smoothstep(0.,.34,length(max(q,0.)))); } gN.w=fo; } else gN.w=1.;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(roughness+(n2.r-.5)*.30+(n3.g-.5)*.12+gJ*.3,.12,1.);')
      .replace('#include <normal_fragment_maps>', /* glsl */`{ vec3 dp=vec3(T3(vW*1.3+.3+vec3(.012,0,0)).r-n2.r,0.,T3(vW*1.3+.3+vec3(0,0,.012)).r-n2.r)*.55+vec3(T3(vW*4.7+vec3(.01,0,0)).g-n3.g,0.,T3(vW*4.7+vec3(0,0,.01)).g-n3.g)*.05; float k=1.-smoothstep(3.,11.,length(vViewPosition)); normal=normalize(normal-(viewMatrix*vec4(dp*k,0.)).xyz); }`)
      .replace('#include <aomap_fragment>', /* glsl */`reflectedLight.indirectDiffuse*=gN.w; reflectedLight.indirectSpecular*=gN.w*gN.w;
        #ifdef REFLECT
        if(uMirOn>.001){ vec4 q=uMirVP*vec4(vW,1.); vec2 u=q.xy/q.w*.5+.5; float ro=material.roughness; vec2 j=(vec2(ig(gl_FragCoord.xy+uFr*7.3),ig(gl_FragCoord.yx+uFr*3.1+9.))-.5)*ro*ro*.10; vec2 b=(n2.rg-.5)*.010; vec3 c=textureLod(tMir,u+j+b,1.2+ro*3.2).rgb; float nv=saturate(dot(geometryNormal,geometryViewDir)); float F=.045+.955*pow(1.-nv,5.); reflectedLight.indirectSpecular+=c*F*uMirOn*(1.-gJ)*(1.-ro*.55)*1.35; }
        #endif`);
  };
  if (o.reflect) m.defines = { ...m.defines, REFLECT: '' }; m.customProgramCacheKey = () => 'stone' + (o.reflect ? 'R' : ''); return m;
}
export function woodMaterial(color = 0x2a1410) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: .46, metalness: 0 });
  m.onBeforeCompile = s => { s.uniforms.tN = noiseTex; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP; varying vec3 vPN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvec4 wp_=vec4(position,1.);\n#ifdef USE_INSTANCING\nwp_=instanceMatrix*wp_;\n#endif\nvP=wp_.xyz; vPN=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP; varying vec3 vPN; uniform sampler2D tN;').replace('#include <map_fragment>', `float an=atan(vP.z,vP.x); vec4 a=texture2D(tN,vec2(vP.y*.11,an*.9+vP.x*.6)), b=texture2D(tN,vec2(vP.y*.5,vP.x*1.7+vP.z*2.3)); float w=.55+.55*a.b*b.r+.25*b.g; diffuseColor.rgb*=w; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.028,.020,.015),smoothstep(.55,.9,a.a+b.a*.4)*.6);`).replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(roughness+(b.r-.5)*.4+(1.-a.b)*.12,.2,1.);'); };
  m.customProgramCacheKey = () => 'wood'; return m;
}
const bx = (x: number, y: number, z: number, w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
/** 石刻天文图：以北天极为中心的盖图式投影（参照苏州石刻天文图的形制），星官取自真实坐标。 */
export function starChart(sky: { asterisms: [string, string, number[], number[][]][]; xiu: [string, number, number, number, string][] }, size = 1536) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d')!, R = size / 2; g.fillStyle = '#000'; g.fillRect(0, 0, size, size); g.translate(R, R); const r = (dec: number) => (90 - dec) / 146 * R * .94; const P = (ra: number, dec: number) => { const a = ra * Math.PI / 180 + Math.PI / 2; return [-Math.cos(a) * r(dec), -Math.sin(a) * r(dec)] as const; };
  g.lineCap = 'round'; const ring = (d: number, w: number, al: number) => { g.strokeStyle = `rgba(255,255,255,${al})`; g.lineWidth = w; g.beginPath(); g.arc(0, 0, r(d), 0, 7); g.stroke(); };
  ring(58, 2, .55); ring(0, 2.4, .75); ring(-56, 4, .9); ring(-60, 1.6, .6); g.beginPath(); g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2; for (let i = 0; i <= 180; i++) { const l = i * 2 * Math.PI / 180, e = .40909, ra = Math.atan2(Math.sin(l) * Math.cos(e), Math.cos(l)) * 180 / Math.PI, de = Math.asin(Math.sin(l) * Math.sin(e)) * 180 / Math.PI, [x, y] = P(ra, de); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
  g.font = `600 ${size * .020 | 0}px "GT Serif", serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [n, , ra] of sky.xiu) { const [x0, y0] = P(ra, 58), [x1, y1] = P(ra, -56), [tx, ty] = P(ra + 3.4, -65); g.strokeStyle = 'rgba(255,255,255,.34)'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.fillStyle = 'rgba(255,255,255,.85)'; g.fillText(n, tx, ty); }
  for (const [, , , segs] of sky.asterisms) for (const s of segs) { g.strokeStyle = 'rgba(255,255,255,.62)'; g.lineWidth = 1.7; g.beginPath(); for (let i = 0; i < s.length; i += 2) { const [x, y] = P(s[i], s[i + 1]); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); g.fillStyle = '#fff'; for (let i = 0; i < s.length; i += 2) if (s[i + 1] > -56) { const [x, y] = P(s[i], s[i + 1]); g.beginPath(); g.arc(x, y, size * .0024, 0, 7); g.fill(); } }
  g.globalCompositeOperation = 'destination-in'; g.beginPath(); g.arc(0, 0, R * .995, 0, 7); g.fill(); const t = new THREE.CanvasTexture(c); t.anisotropy = 8; t.colorSpace = THREE.NoColorSpace; return t;
}
export function buildHall(chart: THREE.Texture | null) {
  const G = new THREE.Group(); G.name = 'hall'; const wood = woodMaterial(0x5c2a1a), dark = woodMaterial(0x2e2018), stone = stoneMaterial({ color: 0x6a665c, rough: .8 }), HH = 6.6, S = 8.0, O = 2.7;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30).rotateX(-Math.PI / 2), stoneMaterial({ tile: .82, reflect: true, color: 0x42423c, rough: .38, ao: true })); floor.receiveShadow = true; floor.name = 'floor'; G.add(floor);
  // 柱网：每面四柱，双圈
  const cols: [number, number][] = []; for (const a of [-1, -.36, .36, 1]) for (const b of [-1, -.36, .36, 1]) if (Math.abs(a) === 1 || Math.abs(b) === 1) cols.push([a * S, b * S]); for (const a of [-1, -.36, .36, 1]) for (const b of [-1, -.36, .36, 1]) if (Math.abs(a) === 1 || Math.abs(b) === 1) cols.push([a * (S + O), b * (S + O)]);
  const shaft = new THREE.LatheGeometry([[.235, 0], [.238, 1.2], [.236, 3], [.226, 4.8], [.206, HH - .06], [.190, HH]].map(p => new THREE.Vector2(p[0], p[1])), 48), plinth = new THREE.LatheGeometry([[0, 0], [.46, 0], [.46, .05], [.44, .075], [.40, .10], [.345, .165], [.300, .205], [.285, .225], [.262, .232], [0, .232]].map(p => new THREE.Vector2(p[0], p[1])), 48);
  const iS = new THREE.InstancedMesh(shaft, wood, cols.length), iP = new THREE.InstancedMesh(plinth, stone, cols.length), M = new THREE.Matrix4(); cols.forEach(([x, z], i) => { iS.setMatrixAt(i, M.makeRotationY(i * 1.3).setPosition(x, .2, z)); iP.setMatrixAt(i, M.makeTranslation(x, 0, z)); }); iS.castShadow = iS.receiveShadow = iP.receiveShadow = true; G.add(iS, iP);
  // 额枋、平板枋、斗拱、檩
  const be: THREE.BufferGeometry[] = []; for (const [R, k] of [[S, 1], [S + O, 1]] as const) for (const s of [-1, 1]) for (const [y, h, d] of [[HH - .55, .42, .26], [HH - 1.12, .24, .20], [HH + .06, .13, .40]] as const) { be.push(bx(0, y, s * R, 2 * R * k + .3, h, d), bx(s * R, y, 0, d, h, 2 * R * k + .3)); }
  for (const s of [-1, 1]) for (const a of [-1, -.36, .36, 1]) { be.push(bx(a * S, HH - .5, s * (S + O / 2), .22, .34, O), bx(s * (S + O / 2), HH - .5, a * S, O, .34, .22)); }
  const beams = new THREE.Mesh(mergeGeometries(be), wood); beams.castShadow = beams.receiveShadow = true; G.add(beams);
  const dg: THREE.BufferGeometry[] = [bx(0, .09, 0, .30, .18, .30)]; for (let l = 0; l < 3; l++) { const y = .24 + l * .20, w = .62 + l * .30; dg.push(bx(0, y, 0, w, .11, .10), bx(0, y, 0, .10, .11, w)); for (const s of [-1, 1]) dg.push(bx(s * (w / 2 - .07), y + .10, 0, .15, .09, .15), bx(0, y + .10, s * (w / 2 - .07), .15, .09, .15)); dg.push(bx(0, y + .10, 0, .15, .09, .15)); }
  const dgG = mergeGeometries(dg), pos: [number, number][] = []; for (const s of [-1, 1]) for (let i = 0; i <= 10; i++) { const t = -S + i * S / 5; pos.push([t, s * S]); if (i && i < 10) pos.push([s * S, t]); } const iD = new THREE.InstancedMesh(dgG, dark, pos.length); pos.forEach(([x, z], i) => iD.setMatrixAt(i, M.makeTranslation(x, HH + .12, z))); iD.receiveShadow = true; G.add(iD);
  // 藻井：八角层层内收，中央天窗
  const cz: THREE.BufferGeometry[] = []; const oct = (r0: number, r1: number, y0: number, y1: number) => { const sh = new THREE.CylinderGeometry(r1, r0, y1 - y0, 8, 1, true).rotateY(Math.PI / 8).translate(0, (y0 + y1) / 2, 0); return sh; };
  let r0 = 6.2, y = HH + .72; for (let i = 0; i < 7; i++) { const r1 = r0 - .55; cz.push(oct(r0, r0, y, y + .16), oct(r0, r1, y + .16, y + .17), oct(r1, r1 - .06, y + .17, y + .42)); r0 = r1 - .06; y += .42; } const cm = woodMaterial(0x3c281c); cm.side = THREE.DoubleSide; const caisson = new THREE.Mesh(mergeGeometries(cz), cm); caisson.receiveShadow = true; G.add(caisson);
  const hole = new THREE.Shape().moveTo(-14, -14).lineTo(14, -14).lineTo(14, 14).lineTo(-14, 14).closePath(), op = new THREE.Path(); for (let i = 0; i <= 8; i++) { const a = i * Math.PI / 4 + Math.PI / 8; i ? op.lineTo(6.2 * Math.cos(a), 6.2 * Math.sin(a)) : op.moveTo(6.2 * Math.cos(a), 6.2 * Math.sin(a)); } hole.holes.push(op); const ceil = new THREE.Mesh(new THREE.ShapeGeometry(hole).rotateX(Math.PI / 2).translate(0, HH + .73, 0), dark); G.add(ceil);
  const jo: THREE.BufferGeometry[] = []; for (let i = -9; i <= 9; i++) for (const s of [-1, 1]) if (Math.abs(i * 1.1) < 10) jo.push(bx(i * 1.1, HH + .66, s * (S + .8), .10, .12, 5.4), bx(s * (S + .8), HH + .66, i * 1.1, 5.4, .12, .10)); const joi = new THREE.Mesh(mergeGeometries(jo), dark); G.add(joi);
  // 格扇墙
  const wl: THREE.BufferGeometry[] = [], W = S + O; for (let f = 0; f < 4; f++) { const q: THREE.BufferGeometry[] = []; for (let i = -9; i <= 9; i++) { const x = i * 1.18; if (f === 0 && Math.abs(i) < 3) continue; q.push(bx(x, 2.6, -W, .10, 5.2, .10)); if (i < 9 && !(f === 0 && i === -3)) { const cx = x + .59; q.push(bx(cx, .55, -W, 1.10, 1.1, .05), bx(cx, 1.16, -W, 1.10, .07, .09), bx(cx, 4.5, -W, 1.10, .07, .09)); for (let k = 1; k < 7; k++) q.push(bx(x + k * .168, 2.83, -W, .020, 3.3, .034)); for (let k = 0; k < 15; k++) q.push(bx(cx, 1.36 + k * .215, -W, 1.10, .020, .034)); } } q.push(bx(0, 5.0, -W, 21.4, .35, .16), bx(0, 5.9, -W, 21.4, .12, .10)); const m = mergeGeometries(q); m.rotateY(-f * Math.PI / 2); wl.push(m); } const lattice = new THREE.Mesh(mergeGeometries(wl), dark); G.add(lattice);
  const paper = new THREE.Mesh(new THREE.BoxGeometry(2 * W + .3, 9, 2 * W + .3), new THREE.MeshStandardMaterial({ color: 0x1b1d1c, roughness: 1, side: THREE.BackSide })); paper.position.y = 4.4; G.add(paper);
  // 北壁石刻天文图
  if (chart) { const sm = new THREE.MeshStandardMaterial({ color: 0x23221f, roughness: .72, metalness: 0, bumpMap: chart, bumpScale: -2.2, emissiveMap: chart, emissive: new THREE.Color(.62, .44, .22), emissiveIntensity: .16 }); const d = new THREE.Mesh(new THREE.CircleGeometry(2.55, 128), sm); d.position.set(0, 3.35, -W + .30); d.receiveShadow = true; const fr = new THREE.Mesh(new THREE.TorusGeometry(2.61, .06, 16, 160), new THREE.MeshStandardMaterial({ color: 0x5a4022, metalness: .9, roughness: .42 })); fr.position.copy(d.position); const bk = new THREE.Mesh(bx(0, 3.3, -W + .16, 6.4, 6.6, .2), stone); G.add(d, fr, bk); G.userData.chart = sm; }
  void V; return { group: G, floor };
}
