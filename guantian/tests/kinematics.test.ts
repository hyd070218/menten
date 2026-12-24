import { describe, it, expect } from 'vitest';
import { Mechanism, Joint, JOINTS, sightDir, dirToSight, wrap360, wrap180, DU } from '../src/mechanics/kinematics';
import dims from '../src/data/dimensions.json';
const run = (m: Mechanism, s: number, dt = 1 / 60) => { for (let t = 0; t < s; t += dt) m.step(dt); };
describe('关节约束', () => {
  it('窥管不会越过行程边界，且边界处速度归零', () => { const j = new Joint(JOINTS.tube); j.spin(400); for (let i = 0; i < 600; i++) j.step(1 / 60); expect(j.angle).toBe(180); expect(j.vel).toBe(0); j.spin(-400); for (let i = 0; i < 600; i++) j.step(1 / 60); expect(j.angle).toBe(0); j.set(999); expect(j.angle).toBe(180); });
  it('松手后因摩擦在有限时间内完全停住', () => { for (const id of ['sanchen', 'siyou', 'tube'] as const) { const j = new Joint(JOINTS[id]); j.set(60); j.vel = 60; let t = 0; while (j.moving && t < 60) { j.step(1 / 60); t += 1 / 60; } expect(t).toBeLessThan(20); expect(j.vel).toBe(0); } });
  it('重环比窥管惯性大：同样初速滑行更远', () => { const slide = (id: 'sanchen' | 'tube') => { const j = new Joint(JOINTS[id]); j.set(40); j.vel = 30; const a = j.angle; while (j.moving) j.step(1 / 60); return j.angle - a; }; expect(slide('sanchen')).toBeGreaterThan(slide('tube') * 3); });
  it('moveTo 取最近路径并精确到达', () => { const m = new Mechanism(); m.joints.siyou.set(350); m.joints.siyou.moveTo(10); run(m, 4); expect(m.joints.siyou.value).toBeCloseTo(10, 6); expect(m.joints.siyou.travel).toBeCloseTo(20, 4); });
  it('步长无关：30/60/144 Hz 结果一致', () => { const f = (hz: number) => { const j = new Joint(JOINTS.sanchen); j.moveTo(73); for (let i = 0; i < 6 * hz; i++) j.step(1 / hz); return j.angle; }; expect(f(30)).toBeCloseTo(73, 5); expect(f(144)).toBeCloseTo(f(30), 5); });
});
describe('长期精度', () => {
  it('十万步匀速旋转后，角度与解析值一致（无漂移）', () => { const j = new Joint(JOINTS.sanchen); for (let i = 0; i < 100000; i++) { j.grab(i * .37); j.step(1 / 60); } j.release(); j.stop(); j.set(wrap360(99999 * .37)); expect(j.value).toBeCloseTo(wrap360(99999 * .37), 9); });
  it('任意操作后归位，恢复初始姿态', () => { const m = new Mechanism(), p0 = m.pose(); m.joints.sanchen.spin(80); m.joints.siyou.spin(-55); m.joints.tube.spin(20); run(m, 47); m.home(); run(m, 8); const p = m.pose(); expect(wrap180(p.sanchen - p0.sanchen)).toBeCloseTo(0, 6); expect(wrap180(p.siyou - p0.siyou)).toBeCloseTo(0, 6); expect(p.tube).toBeCloseTo(p0.tube, 6); });
  it('保存与恢复姿态可逆', () => { const m = new Mechanism(); const q = { sanchen: 123.456, siyou: 271.25, tube: 88.8 }; m.setPose(q); expect(m.pose()).toEqual(q); });
});
describe('视轴解算', () => {
  it('方向 ↔ (时角, 去极角) 互逆', () => { for (let H = 0; H < 360; H += 17) for (let p = 1; p < 180; p += 13) { const s = dirToSight(...sightDir(H, p)); expect(s.p).toBeCloseTo(p, 9); expect(Math.abs(wrap180(s.H - H))).toBeLessThan(1e-9); } });
  it('去极 0° 指北天极；时角 0°、去极 90° 指赤道上中天', () => { expect(sightDir(0, 0)[1]).toBeCloseTo(1); expect(sightDir(0, 90)[2]).toBeCloseTo(1); expect(sightDir(90, 90)[0]).toBeCloseTo(-1); });
  it('一古度 = 360/365.25°', () => { expect(DU).toBeCloseTo(.985626, 6); });
});
describe('运动干涉（按尺寸表解析核验包络）', () => {
  const { liuhe: L, sanchen: S, siyou: Y } = dims;
  it('三辰仪外缘处处小于六合仪内净空', () => { const swept = Math.max(S.solstitial.ro, S.equator.ro, S.ecliptic.ro, S.equinoctial.ro), corner = Math.hypot(S.ecliptic.ro, S.ecliptic.gap / 2 + S.ecliptic.t); expect(L.equator.ri - S.equator.ro).toBeGreaterThanOrEqual(.009); expect(L.meridian.ri - corner).toBeGreaterThan(.02); expect(L.equator.ri).toBeGreaterThan(swept); });
  it('四游仪外角小于三辰仪内净空', () => { const c = Math.hypot(Y.ring.ro, Y.ring.gap / 2 + Y.ring.t), inner = Math.min(S.solstitial.ri, S.equator.ri, S.ecliptic.ri, S.equinoctial.ri); expect(inner - c).toBeGreaterThan(.008); });
  it('窥管扫掠半径小于枢轴方块与联距键', () => { const tip = Math.hypot(Y.tube.half, Y.tube.s / 2 + .014); expect(tip).toBeLessThan(.6245); });
  it('三层轴径嵌套且留有转动间隙', () => { expect(Y.shaft.r).toBeLessThan(S.sleeve.ri); expect(S.sleeve.ro).toBeLessThan(L.bearing.bore); expect(S.sleeve.ri - Y.shaft.r).toBeLessThan(.002); expect(L.bearing.bore - S.sleeve.ro).toBeLessThan(.002); });
});
