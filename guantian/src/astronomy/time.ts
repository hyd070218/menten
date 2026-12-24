import * as Astro from 'astronomy-engine';
import { wrap360, DU } from '../mechanics/kinematics';
import INS from '../data/inscriptions.json';
/** 天文量计算。太阳、月亮、五星用 astronomy-engine（VSOP87/NOVAS 截断模型）；恒星用 J2000 星表经岁差章动旋转到当日真赤道。 */
export class SkyClock {
  date = new Date(); rate = 1; paused = false; longitude = 118.82; latitude = 32.07;
  tick(dt: number) { if (!this.paused) this.date = new Date(this.date.getTime() + dt * 1000 * this.rate); }
  /** 地方真恒星时（度）。 */
  lst() { return wrap360(Astro.SiderealTime(this.date) * 15 + this.longitude); }
  /** J2000 赤道 → 当日真赤道 3×3 矩阵（行主序）。 */
  precession(): number[][] { const r = Astro.Rotation_EQJ_EQD(this.date).rot; return [[r[0][0], r[1][0], r[2][0]], [r[0][1], r[1][1], r[2][1]], [r[0][2], r[1][2], r[2][2]]]; }
  toDate(raDeg: number, decDeg: number): { ra: number; dec: number } { const a = raDeg * Math.PI / 180, d = decDeg * Math.PI / 180, v = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)], m = this.precession(), q = m.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]); return { ra: wrap360(Math.atan2(q[1], q[0]) * 180 / Math.PI), dec: Math.asin(Math.max(-1, Math.min(1, q[2]))) * 180 / Math.PI }; }
  body(b: BodyId): { ra: number; dec: number; mag: number } { const o = new Astro.Observer(this.latitude, this.longitude, 260), e = Astro.Equator(Astro.Body[b], this.date, o, true, true); return { ra: wrap360(e.ra * 15), dec: e.dec, mag: Astro.Illumination(Astro.Body[b], this.date).mag }; }
  hourAngle(ra: number) { return wrap360(this.lst() - ra); }
  altAz(ra: number, dec: number) { const H = this.hourAngle(ra) * Math.PI / 180, d = dec * Math.PI / 180, f = this.latitude * Math.PI / 180; const alt = Math.asin(Math.sin(d) * Math.sin(f) + Math.cos(d) * Math.cos(f) * Math.cos(H)); const az = Math.atan2(-Math.cos(d) * Math.sin(H), Math.sin(d) * Math.cos(f) - Math.cos(d) * Math.sin(f) * Math.cos(H)); return { alt: alt * 180 / Math.PI, az: wrap360(az * 180 / Math.PI) }; }
}
export type BodyId = 'Sun' | 'Moon' | 'Mercury' | 'Venus' | 'Mars' | 'Jupiter' | 'Saturn';
export const BODIES: { id: BodyId; name: string; old: string; color: number }[] = [
  { id: 'Sun', name: '太阳', old: '日', color: 0xffe2a8 }, { id: 'Moon', name: '月亮', old: '月', color: 0xeef0f2 }, { id: 'Mercury', name: '水星', old: '辰星', color: 0xd8cfc0 }, { id: 'Venus', name: '金星', old: '太白', color: 0xfff6dc },
  { id: 'Mars', name: '火星', old: '荧惑', color: 0xff9a66 }, { id: 'Jupiter', name: '木星', old: '岁星', color: 0xffe8c4 }, { id: 'Saturn', name: '土星', old: '镇星', color: 0xf0dca8 } ];

const NUM = '〇一二三四五六七八九';
export function cnNum(n: number): string { n = Math.round(n); if (n === 0) return '〇'; const h = Math.floor(n / 100), t = Math.floor(n / 10) % 10, o = n % 10; let s = ''; if (h) s += NUM[h] + '百'; if (t) s += (t > 1 || h ? NUM[t] : '') + '十'; else if (h && o) s += '〇'; if (o) s += NUM[o]; return s; }
/** 现代度 → 古度文字，如 “三十四度半强”。以四分度为最小读数（与环上刻线一致）。 */
export function duText(deg: number): string { const du = deg / DU, q = Math.round(du * 4); const w = Math.floor(q / 4), r = q % 4; return `${w ? cnNum(w) : '初'}度${['', '少', '半', '太'][r]}`; }
/** 环面铭刻的二十八宿（以春分点为起算，单位现代度）。 */
export const RING_XIU = (() => { const w = INS.xiuEquatorial; const s: number[] = []; let a = 0; for (const x of w) { s.push(a); a += x; } const o = s[14] + INS.equinoxInKui; return INS.xiuNames.map((n, i) => ({ name: n, start: wrap360((s[i] - o) * DU), width: w[i] * DU })); })();
export function xiuOf(ra: number, table: { name: string; start: number }[]): { name: string; into: number } { let best = table[0], d = 999; for (const x of table) { const e = wrap360(ra - x.start); if (e < d) { d = e; best = x; } } return { name: best.name, into: d }; }
/** 百刻制时刻：时角 0°=午正。 */
export function shichen(H: number): string { const h = wrap360(H + 180) / 15, i = Math.floor(h), f = (h - i) * 25; const n = INS.shichen[Math.floor((i + 1) / 2) % 12] + (i % 2 ? '初' : '正'); const k = Math.min(4, Math.floor(f / 6)); return `${n}${k ? NUM[k] : '初'}刻`; }
export const hms = (deg: number) => { const h = wrap360(deg) / 15, a = Math.floor(h), m = Math.floor((h - a) * 60), s = Math.floor(((h - a) * 60 - m) * 60); return `${String(a).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`; };
export const dms = (d: number) => { const s = d < 0 ? '−' : '+', a = Math.abs(d), x = Math.floor(a), m = Math.floor((a - x) * 60); return `${s}${String(x).padStart(2, '0')}° ${String(m).padStart(2, '0')}′`; };
