/**
 * 机械运动学：三个转动副，全部为解析约束（无刚体求解器，因此不会漂移或抖动）。
 *   sanchen 三辰仪：绕极轴，周日方向（自东向西）为正
 *   siyou   四游仪：绕极轴，时角为正
 *   tube    窥管  ：绕四游仪横轴，去极角（自北天极量起）
 * 角度单位：度。操作经弹簧-阻尼跟随，松手后按转动惯量与轴承摩擦自然减速。
 */
export type JointId = 'sanchen' | 'siyou' | 'tube';
export interface JointSpec { id: JointId; name: string; axis: string; min: number; max: number; wrap: boolean; inertia: number; friction: number; viscous: number; home: number }
export const JOINTS: Record<JointId, JointSpec> = {
  sanchen: { id: 'sanchen', name: '三辰仪', axis: '极轴', min: -Infinity, max: Infinity, wrap: true, inertia: 1.0, friction: 7, viscous: .55, home: 0 },
  siyou: { id: 'siyou', name: '四游仪', axis: '极轴', min: -Infinity, max: Infinity, wrap: true, inertia: .55, friction: 9, viscous: .75, home: 0 },
  tube: { id: 'tube', name: '窥管', axis: '四游仪横轴', min: 0, max: 180, wrap: false, inertia: .16, friction: 16, viscous: 1.5, home: 57.93 },
};
export const DU = 360 / 365.25;
export const wrap360 = (a: number) => { const r = a % 360; return r < 0 ? r + 360 : r + 0; };
export const wrap180 = (a: number) => { const r = wrap360(a + 180) - 180; return r === -180 ? 180 : r; };

export class Joint {
  angle: number; vel = 0; travel = 0; private goal: number | null = null; private drive: { v: number } | null = null; private go: { to: number; w: number } | null = null; hitLimit = 0;
  constructor(readonly spec: JointSpec) { this.angle = spec.home; }
  get value() { return this.spec.wrap ? wrap360(this.angle) : this.angle; }
  get moving() { return Math.abs(this.vel) > 1e-4 || this.goal !== null || this.drive !== null || this.go !== null; }
  clamp(a: number) { return Math.min(this.spec.max, Math.max(this.spec.min, a)); }
  /** 手拖动：设定跟随目标（绝对角，未归一化）。 */
  grab(a: number) { this.go = null; this.drive = null; this.goal = this.clamp(a); }
  release(snapStep = 0) { if (this.goal === null) return; this.goal = null; if (snapStep > 0) this.moveTo(Math.round((this.angle + this.vel * .12) / snapStep) * snapStep); }
  /** 匀速驱动（度/秒），0 停止。 */
  spin(v: number) { this.goal = null; this.go = null; this.drive = v ? { v } : null; }
  get spinning() { return this.drive?.v ?? 0; }
  /** 平滑转至指定角；可循环关节取最近路径。 */
  moveTo(a: number, w = 5.5) { this.goal = null; this.drive = null; const t = this.spec.wrap ? this.angle + wrap180(a - this.angle) : this.clamp(a); this.go = { to: t, w }; }
  /** 立即置角（精确输入、姿态恢复、测试）。 */
  set(a: number) { this.goal = this.go = this.drive = null; this.vel = 0; this.angle = this.spec.wrap ? wrap360(a) : this.clamp(a); }
  stop() { this.goal = this.go = this.drive = null; this.vel = 0; }
  step(dt: number) {
    const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n, a0 = this.angle; this.hitLimit = 0;
    for (let i = 0; i < n; i++) {
      if (this.goal !== null || this.go) {                                   // 临界阻尼弹簧：重环迟缓，窥管轻捷
        const to = this.goal ?? this.go!.to, w = this.go ? this.go.w : 9 / Math.sqrt(this.spec.inertia + .12); const x = this.angle - to;
        const acc = -w * w * x - 2 * w * this.vel; this.vel += acc * h; this.angle += this.vel * h;
        if (this.go && Math.abs(this.angle - to) < 1e-4 && Math.abs(this.vel) < 1e-3) { this.angle = to; this.vel = 0; this.go = null; }
      } else if (this.drive) { this.vel += (this.drive.v - this.vel) * Math.min(1, h * 3 / (this.spec.inertia + .2)); this.angle += this.vel * h; }
      else if (this.vel) {                                                   // 自由转动：库仑摩擦 + 黏滞阻尼
        const s = Math.sign(this.vel), dv = (this.spec.friction + this.spec.viscous * Math.abs(this.vel)) / (this.spec.inertia + .15) * h; this.vel = Math.abs(this.vel) <= dv ? 0 : this.vel - s * dv; this.angle += this.vel * h;
      }
      if (this.angle < this.spec.min) { this.hitLimit = this.vel; this.angle = this.spec.min; this.vel = 0; } else if (this.angle > this.spec.max) { this.hitLimit = this.vel; this.angle = this.spec.max; this.vel = 0; }
    }
    this.travel += this.angle - a0;
    if (this.spec.wrap && this.goal === null && !this.go && Math.abs(this.angle) > 3600) this.angle = wrap360(this.angle);
    return this.angle !== a0;
  }
}
export type Pose = Record<JointId, number>;
export class Mechanism {
  joints: Record<JointId, Joint> = { sanchen: new Joint(JOINTS.sanchen), siyou: new Joint(JOINTS.siyou), tube: new Joint(JOINTS.tube) };
  step(dt: number) { let m = false; for (const j of Object.values(this.joints)) m = j.step(dt) || m; return m; }
  get moving() { return Object.values(this.joints).some(j => j.moving); }
  pose(): Pose { return { sanchen: this.joints.sanchen.value, siyou: this.joints.siyou.value, tube: this.joints.tube.value }; }
  setPose(p: Partial<Pose>, animate = false) { for (const k in p) { const j = this.joints[k as JointId], v = p[k as JointId]!; if (animate) j.moveTo(v, 3.6); else j.set(v); } }
  home(animate = true) { this.setPose({ sanchen: JOINTS.sanchen.home, siyou: JOINTS.siyou.home, tube: JOINTS.tube.home }, animate); for (const j of Object.values(this.joints)) j.travel = 0; }
}
/** 四游仪时角 H、去极角 p（度）→ 极轴坐标系单位向量 (X'东, Y'北极, Z'赤道上中天)。 */
export function sightDir(H: number, p: number): [number, number, number] { const h = H * Math.PI / 180, q = p * Math.PI / 180; return [-Math.sin(q) * Math.sin(h), Math.cos(q), Math.sin(q) * Math.cos(h)]; }
export function dirToSight(x: number, y: number, z: number): { H: number; p: number } { const r = Math.hypot(x, y, z); return { p: Math.acos(Math.max(-1, Math.min(1, y / r))) * 180 / Math.PI, H: wrap360(Math.atan2(-x, z) * 180 / Math.PI) }; }
