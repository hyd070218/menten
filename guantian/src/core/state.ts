/** 全局状态：单一数据源 + 细粒度订阅。 */
export type EnvId = 'hall' | 'sky' | 'lab';
export type ModeId = 'free' | 'mech' | 'explode' | 'section' | 'micro' | 'observe' | 'measure';
export type QualityId = 'low' | 'medium' | 'high' | 'ultra';
export type FinishId = 'aged' | 'verdigris' | 'polished';

export interface State {
  ready: boolean; intro: boolean; env: EnvId; mode: ModeId; quality: QualityId; autoQuality: boolean;
  selected: string | null; hovered: string | null; isolate: boolean; dimOthers: boolean; showAxis: boolean; xray: number;
  uiHidden: boolean; panelLeft: boolean; autoOrbit: boolean; ortho: boolean; showFps: boolean; dof: boolean;
  finish: FinishId; envBrightness: number; keyAzimuth: number; keyElevation: number; inspectLight: boolean;
  snap: boolean; showTrail: boolean; explode: number; mountains: boolean;
  volMaster: number; volAmbient: number; volMech: number; volUi: number; muted: boolean;
}
export const DEFAULTS: State = {
  ready: false, intro: false, env: 'hall', mode: 'free', quality: 'high', autoQuality: true,
  selected: null, hovered: null, isolate: false, dimOthers: false, showAxis: false, xray: 0,
  uiHidden: false, panelLeft: false, autoOrbit: false, ortho: false, showFps: false, dof: false,
  finish: 'aged', envBrightness: 1, keyAzimuth: 0, keyElevation: 0, inspectLight: false,
  snap: false, showTrail: false, explode: 0, mountains: true,
  volMaster: .7, volAmbient: .5, volMech: .8, volUi: .5, muted: false,
};
type K = keyof State; type Fn<T extends K> = (v: State[T], old: State[T]) => void;
class Store {
  private s: State = { ...DEFAULTS }; private m = new Map<K, Set<Fn<any>>>();
  get<T extends K>(k: T): State[T] { return this.s[k]; }
  set<T extends K>(k: T, v: State[T]) { const o = this.s[k]; if (o === v) return; this.s[k] = v; this.m.get(k)?.forEach(f => f(v, o)); }
  on<T extends K>(k: T, f: Fn<T>, now = false) { let q = this.m.get(k); if (!q) this.m.set(k, q = new Set()); q.add(f); if (now) f(this.s[k], this.s[k]); return () => { q!.delete(f); }; }
  toggle(k: { [P in K]: State[P] extends boolean ? P : never }[K]) { this.set(k, !this.s[k]); }
}
export const store = new Store();

const PREF: K[] = ['quality', 'autoQuality', 'finish', 'envBrightness', 'keyAzimuth', 'keyElevation', 'volMaster', 'volAmbient', 'volMech', 'volUi', 'muted', 'showFps', 'dof', 'snap', 'mountains'];
const KEY = 'guantian.prefs.v1';
export function loadPrefs() { try { const p = JSON.parse(localStorage.getItem(KEY) || '{}'); for (const k of PREF) if (k in p && typeof p[k] === typeof DEFAULTS[k]) store.set(k, p[k] as never); } catch { /* 隐私模式下忽略 */ } }
export function watchPrefs() { let t = 0; const save = () => { clearTimeout(t); t = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(PREF.map(k => [k, store.get(k)])))); } catch { /* */ } }, 300); }; PREF.forEach(k => store.on(k, save as never)); }
export function resetPrefs() { for (const k of PREF) if (k !== 'quality') store.set(k, DEFAULTS[k] as never); }
export const local = { get<T>(k: string, d: T): T { try { const v = localStorage.getItem('guantian.' + k); return v ? JSON.parse(v) as T : d; } catch { return d; } }, set(k: string, v: unknown) { try { localStorage.setItem('guantian.' + k, JSON.stringify(v)); } catch { /* */ } } };
