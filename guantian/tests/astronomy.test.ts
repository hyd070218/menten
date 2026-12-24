import { describe, it, expect } from 'vitest';
import { SkyClock, duText, shichen, RING_XIU, xiuOf, cnNum, hms } from '../src/astronomy/time';
import { wrap180, DU } from '../src/mechanics/kinematics';
import INS from '../src/data/inscriptions.json';
describe('天文计算', () => {
  it('格林尼治恒星时：2000-01-01 12:00 UT ≈ 18h41m50s', () => { const c = new SkyClock(); c.longitude = 0; c.date = new Date('2000-01-01T12:00:00Z'); expect(Math.abs(wrap180(c.lst() - 280.4606))).toBeLessThan(.01); });
  it('夏至正午太阳赤纬 ≈ +23.44°，并近于上中天', () => { const c = new SkyClock(); c.date = new Date('2026-06-21T04:06:00Z'); const s = c.body('Sun'); expect(s.dec).toBeGreaterThan(23.4); expect(s.dec).toBeLessThan(23.45); expect(Math.abs(wrap180(c.hourAngle(s.ra)))).toBeLessThan(1.5); expect(c.altAz(s.ra, s.dec).alt).toBeGreaterThan(81); });
  it('岁差矩阵正交；北极星去极不足一度', () => { const c = new SkyClock(); c.date = new Date('2026-12-24T13:00:00Z'); const m = c.precession(); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(m[i][0] * m[j][0] + m[i][1] * m[j][1] + m[i][2] * m[j][2]).toBeCloseTo(i === j ? 1 : 0, 10); const p = c.toDate(37.9529, 89.2641); expect(90 - p.dec).toBeLessThan(.7); });
  it('北天极高度等于地理纬度', () => { const c = new SkyClock(); expect(c.altAz(0, 90).alt).toBeCloseTo(32.07, 6); });
});
describe('传统读数', () => {
  it('二十八宿赤道宿度合周天 365.25 度（《元史》授时历）', () => { expect(INS.xiuEquatorial.reduce((a, b) => a + b, 0)).toBeCloseTo(365.2575, 2); expect(INS.xiuEcliptic.reduce((a, b) => a + b, 0)).toBeCloseTo(365.25, 1); });
  it('春分点在奎、秋分点在轸（《明史》所记“黄赤二道交于奎轸”）', () => { expect(xiuOf(0, RING_XIU).name).toBe('奎'); expect(xiuOf(180, RING_XIU).name).toBe('軫'); });
  it('百刻：时角 0 为午正，90 为酉正，180 为子正', () => { expect(shichen(0)).toBe('午正初刻'); expect(shichen(90)).toBe('酉正初刻'); expect(shichen(180)).toBe('子正初刻'); expect(shichen(-15)).toBe('午初初刻'); expect(shichen(3.6)).toBe('午正一刻'); });
  it('古度读数以四分为最小单位', () => { expect(duText(0)).toBe('初度'); expect(duText(DU * 34.5)).toBe('三十四度半'); expect(duText(DU * 108.25)).toBe('一百〇八度少'); expect(cnNum(120)).toBe('一百二十'); expect(hms(90)).toBe('06h 00m 00s'); });
});
