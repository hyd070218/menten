import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { PARTS, PART_BY_ID, SYSTEMS } from '../src/data/parts';
import scene from '../src/data/scene.json';
import dims from '../src/data/dimensions.json';
import { keys, sampleKeys, DUR } from '../src/animation/intro';
import { HOME } from '../src/camera/rig';
import { circ } from '../src/interaction/measure';
import { decodeBase64 } from '../src/utils/assets';
describe('零件知识库', () => {
  it('每个模型节点恰好归属一个零件', () => { for (const n of scene.nodes) expect(PARTS.filter(p => p.nodes.test(n.id)).map(p => p.id), n.id).toHaveLength(1); });
  it('每个零件至少对应一个节点，编号唯一，字段齐全，关联有效', () => { expect(PART_BY_ID.size).toBe(PARTS.length); for (const p of PARTS) { expect(scene.nodes.some(n => p.nodes.test(n.id)), p.id).toBe(true); for (const k of ['name', 'en', 'use', 'how', 'joint', 'motion', 'basis', 'history'] as const) expect(p[k].length, p.id + '.' + k).toBeGreaterThan(0); expect(SYSTEMS[p.sys]).toBeTruthy(); for (const r of p.related) expect(PART_BY_ID.has(r), `${p.id} → ${r}`).toBe(true); } });
  it('推测性复原均已注明', () => { for (const p of PARTS.filter(q => q.conf === 'C')) expect(p.basis + p.how, p.id).toMatch(/推测/); });
});
describe('尺寸与资源', () => {
  it('总高、基座与史料一致', () => { expect(dims.center[1] + dims.liuhe.meridian.ro).toBeCloseTo(3.22, 6); expect(dims.base.half * 2).toBeCloseTo(2.45, 6); });
  it('三档 GLB 为有效 glTF 二进制，含全部零件节点', () => { for (const t of ['lo', 'mid', 'hi']) { const b = fs.readFileSync(`public/models/armillary-${t}.glb`); expect(b.toString('ascii', 0, 4)).toBe('glTF'); const j = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12))); const names = new Set(j.nodes.map((n: { name: string }) => n.name)); for (const n of scene.nodes) expect(names.has(n.id), n.id).toBe(true); } });
  it('单文件不超过 GitHub 限制', () => { const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]); for (const f of walk('public')) expect(fs.statSync(f).size, f).toBeLessThan(50e6); });
  it('恒星数据完整：4 万余颗，二十八宿距星齐全', () => { expect(fs.statSync('public/data/stars.bin').size / 8).toBeGreaterThan(40000); const s = JSON.parse(fs.readFileSync('public/data/sky.json', 'utf8')); expect(s.xiu).toHaveLength(28); expect(s.asterisms.length).toBeGreaterThan(280); });
});
describe('片头镜头', () => {
  it('位置与速度连续，终点即默认视角', () => { const K = keys(HOME.radius), f = 1 / 240; let p = sampleKeys(K, 0), v: number[] | null = null; for (let t = f; t <= DUR; t += f) { const q = sampleKeys(K, t), w = q.slice(0, 3).map((x, i) => (x - p[i]) / f); expect(Math.hypot(...w)).toBeLessThan(3.2); if (v) expect(Math.hypot(...w.map((x, i) => x - v![i]))).toBeLessThan(.12); v = w; p = q; } const e = sampleKeys(K, DUR); expect(e[4]).toBeCloseTo(HOME.target.y, 6); expect(Math.hypot(e[0] - HOME.target.x, e[1] - HOME.target.y, e[2] - HOME.target.z)).toBeCloseTo(HOME.radius, 6); });
});
describe('测量', () => { it('圆拟合复原已知圆', () => { const X: number[] = [], Y: number[] = []; for (let i = 0; i < 50; i++) { const a = i * .11; X.push(3 + .8585 * Math.cos(a)); Y.push(-2 + .8585 * Math.sin(a)); } const [x, y, r] = circ(X, Y)!; expect(x).toBeCloseTo(3, 9); expect(y).toBeCloseTo(-2, 9); expect(r).toBeCloseTo(.8585, 9); }); });
describe('资源读取', () => { it('Base64 后备通道逐字节还原模型文件', () => { const b = fs.readFileSync('public/models/armillary-lo.glb'); const u = decodeBase64(b.toString('base64')); expect(u.length).toBe(b.length); expect(Buffer.compare(Buffer.from(u), b)).toBe(0); }); });
