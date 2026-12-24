import * as THREE from 'three';
import type { App } from '../core/app';
import { h } from './dom';
/** 场景标签：投影到屏幕、按优先级避让，被遮挡或拥挤时隐去。 */
export interface Label { pos: THREE.Vector3 | (() => THREE.Vector3 | null); el: HTMLElement; pri: number; dx?: number; dy?: number; center?: boolean; far?: boolean; w?: number; hh?: number; on?: boolean }
export class Labels {
  root = h('div', { class: 'labels', 'aria-hidden': 'true' }); private g = new Map<string, Label[]>(); private v = new THREE.Vector3(); private t = 0;
  constructor(private app: App) {}
  set(group: string, list: Label[]) { this.g.get(group)?.forEach(l => l.el.remove()); this.g.set(group, list); for (const l of list) this.root.append(l.el); }
  clear(group: string) { this.set(group, []); }
  static make(cls: string, html: string) { return h('div', { class: 'lb ' + cls, html }); }
  update(dt: number) {
    this.t += dt; if (!this.app.rig.moved && this.t < .12) return; this.t = 0; const cam = this.app.rig.cam, { w, h } = this.app.rig; const all = [...this.g.values()].flat().sort((a, b) => b.pri - a.pri), used: [number, number, number, number][] = []; const dir = cam.getWorldDirection(new THREE.Vector3());
    for (const l of all) { const p = typeof l.pos === 'function' ? l.pos() : l.pos; let ok = !!p; if (p) { this.v.copy(p); ok = this.v.clone().sub(cam.position).dot(dir) > 0; this.v.project(cam as THREE.PerspectiveCamera); const x = (this.v.x + 1) / 2 * w + (l.dx ?? 0), y = (1 - this.v.y) / 2 * h + (l.dy ?? 0); if (!l.w) { l.w = l.el.offsetWidth; l.hh = l.el.offsetHeight; } const X = l.center ? x - l.w / 2 : x, Y = y - l.hh! / 2; ok = ok && x > -40 && x < w + 40 && y > 66 && y < h - 84; if (ok) { const b: [number, number, number, number] = [X - 5, Y - 3, X + l.w + 5, Y + l.hh! + 3]; if (used.some(u => b[0] < u[2] && b[2] > u[0] && b[1] < u[3] && b[3] > u[1])) ok = false; else used.push(b); } l.el.style.transform = `translate(${X.toFixed(1)}px,${Y.toFixed(1)}px)`; } if (l.on !== ok) { l.on = ok; l.el.style.opacity = ok ? '1' : '0'; } }
  }
}
