import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { asset, hasAsset, fetchBinary } from '../utils/assets';
import dims from '../data/dimensions.json'; import scene from '../data/scene.json';
export const DIM = dims; export type Tier = 'lo' | 'mid' | 'hi';
export interface NodeDef { id: string; mesh: string; group: 'ground' | 'world' | 'polar'; matrix: number[] }
export const NODES = scene.nodes as NodeDef[];
export const PHI = THREE.MathUtils.degToRad(dims.latitude);
export const CENTER = new THREE.Vector3(...(dims.center as [number, number, number]));
/** 极轴坐标系 → 世界：X'=东，Y'=北天极，Z'=赤道上中天点。 */
export const POLAR = new THREE.Matrix4().set(1, 0, 0, CENTER.x, 0, Math.sin(PHI), Math.cos(PHI), CENTER.y, 0, -Math.cos(PHI), Math.sin(PHI), CENTER.z, 0, 0, 0, 1);
const GROUP = { ground: new THREE.Matrix4(), world: new THREE.Matrix4().makeTranslation(CENTER), polar: POLAR };

/** 让出主线程（不受后台标签页定时器节流影响）。 */
const breathe = () => new Promise<void>(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
/** 离线单文件版不含最高精度模型，自动退到现有的最高档。 */
export const bestTier = (t: Tier): Tier => hasAsset(`models/armillary-${t}.glb`) ? t : 'mid';
/** 载入一档 GLB，返回 网格名 → 几何（已反量化为米制浮点，法线保留 16 位）。 */
export async function loadTier(t: Tier, onProgress?: (f: number) => void): Promise<Map<string, THREE.BufferGeometry>> {
  const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder); const out = new Map<string, THREE.BufferGeometry>();
  const total = { lo: 2.3e6, mid: 8.7e6, hi: 2.13e7 }[t];
  const g = await l.parseAsync(await fetchBinary(`models/armillary-${t}.glb`, total, onProgress), '');
  const byId = new Map(NODES.map(n => [n.id, n])), inv = new THREE.Matrix4(), v = new THREE.Vector3();
  g.scene.updateMatrixWorld(true); const list: [THREE.Mesh, NodeDef][] = [];
  g.scene.traverse(o => { const m = o as THREE.Mesh; if (!m.isMesh) return; const d = byId.get(m.userData.name ?? m.name) ?? byId.get(m.name) ?? NODES.find(n => THREE.PropertyBinding.sanitizeNodeName(n.id) === m.name); if (d && !list.some(x => x[1].mesh === d.mesh)) list.push([m, d]); });
  let t0 = performance.now();
  for (const [m, d] of list) {                                                            // 分片执行：每片约 7 毫秒，片头播放中也不卡顿
    if (performance.now() - t0 > 7) { await breathe(); t0 = performance.now(); }
    inv.multiplyMatrices(GROUP[d.group], new THREE.Matrix4().fromArray(d.matrix)).invert().multiply(m.matrixWorld);       // 量化还原矩阵
    const s = m.geometry, p = s.getAttribute('position'), n = p.count, q = new Float32Array(n * 3); for (let i = 0; i < n; i++) { v.fromBufferAttribute(p, i).applyMatrix4(inv); q[i * 3] = v.x; q[i * 3 + 1] = v.y; q[i * 3 + 2] = v.z; }
    const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.BufferAttribute(q, 3)); b.setAttribute('normal', s.getAttribute('normal')); b.setAttribute('aMask', s.getAttribute('_mask')); b.setIndex(s.getIndex()); b.computeBoundingBox(); b.computeBoundingSphere(); b.name = d.mesh; out.set(d.mesh, b);
  }
  return out;
}
export function loadTexture(p: string, srgb = false): Promise<THREE.Texture> {
  return new THREE.TextureLoader().loadAsync(asset('textures/' + p)).then(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 8; return t; });
}
