// 将 Python 建模输出打包为三档标准 GLB（EXT_meshopt_compression + KHR_mesh_quantization）。
// lo：首屏快速加载；mid：平板/手机；hi：桌面与微距。节点名即零件 ID，可在任意 glTF 查看器中打开。
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { Document, NodeIO, Logger } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize, reorder } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import * as THREE from 'three';
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), EX = R + '/.cache/export/', OUT = R + '/public/models/';
await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const sc = JSON.parse(fs.readFileSync(EX + 'scene.json')), D = JSON.parse(fs.readFileSync(R + '/src/data/dimensions.json'));
const phi = THREE.MathUtils.degToRad(D.latitude), s = Math.sin(phi), c = Math.cos(phi), [cx, cy, cz] = D.center;
const G = { ground: new THREE.Matrix4(), world: new THREE.Matrix4().makeTranslation(cx, cy, cz), polar: new THREE.Matrix4().set(1, 0, 0, cx, 0, s, c, cy, 0, -c, s, cz, 0, 0, 0, 1) };
function load(m, lod) {
  const e = m[lod] ?? m['0'], b = fs.readFileSync(EX + e.file), a = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), n = e.nv;
  return { p: new Float32Array(a, 0, n * 3), n: new Float32Array(a, n * 12, n * 3), m: new Uint8Array(a, n * 24, n * 4), i: new Uint32Array(a, n * 28, e.nf * 3) };
}
function simplify(g, ratio, err) {                                     // 环体的低档 LOD：带法线与遮罩约束的误差可控简化
  const nv = g.p.length / 3, at = new Float32Array(nv * 5);
  for (let k = 0; k < nv; k++) { for (let q = 0; q < 3; q++) at[k * 5 + q] = g.n[k * 3 + q]; at[k * 5 + 3] = g.m[k * 4] / 255; at[k * 5 + 4] = g.m[k * 4 + 1] / 255; }
  const [idx] = MeshoptSimplifier.simplifyWithAttributes(g.i, g.p, 3, at, 5, [.35, .35, .35, .15, .15], null, Math.floor(g.i.length * ratio / 3) * 3, err, ['ErrorAbsolute', 'Prune']);
  const map = new Int32Array(nv).fill(-1); let n = 0; const out = new Uint32Array(idx.length); for (let k = 0; k < idx.length; k++) { if (map[idx[k]] < 0) map[idx[k]] = n++; out[k] = map[idx[k]]; }
  const r = { p: new Float32Array(n * 3), n: new Float32Array(n * 3), m: new Uint8Array(n * 4), i: out };
  for (let k = 0; k < nv; k++) { const t = map[k]; if (t < 0) continue; for (let q = 0; q < 3; q++) { r.p[t * 3 + q] = g.p[k * 3 + q]; r.n[t * 3 + q] = g.n[k * 3 + q]; } for (let q = 0; q < 4; q++) r.m[t * 4 + q] = g.m[k * 4 + q]; } return r;
}
const hard = n => /^(liuhe|sanchen|siyou)/.test(n);
const TIER = { lo: { l: '2', r: 1, e: 0 }, mid: { l: '1', r: .30, e: .00030 }, hi: { l: '0', r: 1, e: 0 } };
const only = process.argv.slice(2).filter(x => x in TIER), stats = {};
fs.mkdirSync(OUT, { recursive: true });
for (const [tier, t] of Object.entries(TIER)) {
  if (only.length && !only.includes(tier)) continue;
  const doc = new Document(); doc.setLogger(new Logger(Logger.Verbosity.ERROR)); const buf = doc.createBuffer(), scene = doc.createScene('观天·浑天仪'), mat = doc.createMaterial('古铜').setBaseColorFactor([.30, .25, .16, 1]).setMetallicFactor(.9).setRoughnessFactor(.5);
  const mesh = {}; let uniq = 0, inst = 0;
  for (const [name, m] of Object.entries(sc.meshes)) {
    let g = load(m, t.l); if (hard(name) && t.r < 1) g = simplify(g, t.r, t.e);
    const acc = (type, arr, norm) => doc.createAccessor().setType(type).setArray(arr).setNormalized(!!norm).setBuffer(buf);
    const prim = doc.createPrimitive().setMaterial(mat).setIndices(acc('SCALAR', g.i)).setAttribute('POSITION', acc('VEC3', g.p)).setAttribute('NORMAL', acc('VEC3', g.n)).setAttribute('_MASK', acc('VEC4', g.m, true));
    mesh[name] = doc.createMesh(name).addPrimitive(prim); mesh[name].nf = g.i.length / 3; uniq += g.i.length / 3;
  }
  for (const n of sc.nodes) { const M = G[n.group].clone().multiply(new THREE.Matrix4().fromArray(n.matrix)); scene.addChild(doc.createNode(n.id).setMatrix(M.elements.slice()).setMesh(mesh[n.mesh])); inst += mesh[n.mesh].nf; }
  await doc.transform(reorder({ encoder: MeshoptEncoder, target: 'size' }), quantize({ pattern: /^(POSITION|NORMAL)$/, quantizePosition: tier === 'hi' ? 16 : 15, quantizeNormal: tier === 'hi' ? 12 : 10, quantizationVolume: 'mesh' }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  await io.write(`${OUT}armillary-${tier}.glb`, doc); const kb = fs.statSync(`${OUT}armillary-${tier}.glb`).size / 1024 | 0; stats[tier] = { 唯一三角形: uniq, 场景三角形: inst, KB: kb }; console.log(tier, stats[tier]);
}
fs.writeFileSync(R + '/src/data/scene.json', JSON.stringify({ nodes: sc.nodes.map(n => ({ ...n, matrix: n.matrix.map(x => +x.toFixed(7)) })) }).replace(/\},\{/g, '},\n{'));
