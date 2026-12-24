import './ui/style.css';
import { App } from './core/app';
import { store, loadPrefs, watchPrefs, local, type QualityId } from './core/state';
import { UI } from './ui/ui';
import { h } from './ui/dom';
import { Picker } from './interaction/picker';
import { Pointer } from './interaction/pointer';
import { MeasureKit } from './interaction/measure';
import { Observatory } from './interaction/observe';
import { ExplodeCtl, SectionCtl } from './animation/explode';
import { Intro } from './animation/intro';
import { Sound } from './audio/audio';
import { Lines } from './scene/overlay';
import { shared } from './materials/bronze';
import type { PNode } from './models/instrument';

const boot = document.getElementById('boot')!, q = new URLSearchParams(location.search);
const ORB = `<svg class="orb" viewBox="0 0 200 200" fill="none" stroke="currentColor"><g stroke-width="1"><circle cx="100" cy="100" r="92" opacity=".9"/><circle cx="100" cy="100" r="86" opacity=".35"/><ellipse cx="100" cy="100" rx="92" ry="20" opacity=".8"/><g transform="rotate(-58 100 100)" opacity=".7"><ellipse cx="100" cy="100" rx="76" ry="24"/><path d="M18 100h164" stroke-width="1.6"/></g><g opacity=".55"><ellipse cx="100" cy="100" rx="70" ry="30" transform="rotate(-34 100 100)"/><ellipse cx="100" cy="100" rx="26" ry="70" transform="rotate(32 100 100)"/><animateTransform attributeName="transform" type="rotate" from="0 100 100" to="360 100 100" dur="60s" repeatCount="indefinite"/></g><path d="M62 146 138 54" stroke-width="2.4"/></g></svg>`;
const bar = h('i'), txt = h('div', { class: 'pt' }, '开启殿门'), bt = h('div', { class: 'bt' });
bt.innerHTML = ORB; bt.append(h('h1', {}, '观天'), h('div', { class: 's' }, '仰观天象　俯察机巧'), h('div', { class: 'e' }, 'GUANTIAN — The Art of Celestial Mechanics'), h('div', { class: 'pg' }, bar), txt); boot.replaceChildren(bt);
const fail = (t: string, d: string) => { boot.classList.remove('off'); boot.replaceChildren(h('div', { class: 'bt err' }, h('b', {}, t), h('p', {}, d), h('button', { class: 'chip', onclick: () => location.reload() }, '重新载入'))); (window as any).ready = 'err'; };

/** 初次访问按设备粗选画质；之后尊重用户选择，运行中再由自适应分辨率微调。 */
function detect(r: string): QualityId { const m = /Mobi|Android|iPhone/i.test(navigator.userAgent), pad = /iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1, mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 8; if (/SwiftShader|llvmpipe|Basic Render|Software/i.test(r)) return 'low'; if (pad) return 'high'; if (m) return mem >= 6 ? 'medium' : 'low'; if (/RTX|Radeon RX [67-9]\d{3}|Apple M[2-9]|Arc A[57]/i.test(r)) return 'ultra'; if (/Intel|UHD|Iris|Vega|Mali|Adreno/i.test(r)) return 'medium'; return 'high'; }

async function main() {
  const canvas = document.getElementById('stage') as HTMLCanvasElement; let app: App;
  try { app = new App(canvas); } catch (e) { console.error(e); return fail('无法启动三维画面', '当前浏览器或显卡不支持 WebGL 2。请更新浏览器，或在浏览器设置中开启“硬件加速”后重试。'); }
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fail('图形设备已断开', '显存不足或显卡驱动重置导致画面中断。重新载入后会以较低画质启动。'); store.set('quality', 'low'); });
  loadPrefs(); if (!localStorage.getItem('guantian.prefs.v1')) { const g = app.r.getContext(), e = g.getExtension('WEBGL_debug_renderer_info'); store.set('quality', detect(e ? String(g.getParameter(e.UNMASKED_RENDERER_WEBGL)) : '')); } if (q.get('q')) store.set('quality', q.get('q') as QualityId); watchPrefs();
  try { await app.boot((f, s) => { bar.style.width = f * 100 + '%'; txt.textContent = s; }); } catch (e) { console.error('BOOT', e); return fail('资源载入失败', '模型或贴图没有完整下载。请检查网络后重试；若为离线包，请通过附带的启动程序打开，不要直接双击网页文件。'); }
  const film = h('div', { class: 'film' }, h('h2', { html: '观天<i>·</i>浑天仪' }), h('p', {}, 'GUANTIAN')); const sound = new Sound(), picker = new Picker(app), pointer = new Pointer(app, picker, canvas), measure = new MeasureKit(app), obs = new Observatory(app), explode = new ExplodeCtl(app), section = new SectionCtl(app, shared.uClip), intro = new Intro(app, film); obs.init();
  const ui = new UI({ app, pointer, picker, measure, obs, explode, section, intro, sound, film }); const ax = new Lines(260, { width: 1.8, hidden: .45 }); ax.visible = false; app.overlay.add(ax); ui.attachAxis(ax);
  /** 每个零件的目标不透明度：独立 > 透明周围 > 透视 > 云山开关。 */
  const want = (n: PNode) => { const s = store.get('selected'), me = n.part.id === s; if (n.part.id.startsWith('mountain') && !store.get('mountains')) return 0; if (s && store.get('isolate')) return me ? 1 : 0; if (s && store.get('dimOthers')) return me ? 1 : .10; const x = store.get('xray'); if (x > 0) { const k = { base: 1, support: 1, liuhe: .92, sanchen: .62, siyou: 0 }[n.part.sys]; return 1 - x * k; } return 1; };
  let ticks = 0, lim = 0; app.plugins.push({ update: (dt, t) => { let c = false; c = intro.update(dt) || c; c = explode.update(dt) || c; c = app.ins.updateFade(dt, want) || c; pointer.update(dt); obs.update(); c = ui.update(dt) || c; const J = app.ins.mech.joints; sound.listen(app.rig.cam.matrixWorld.elements); sound.update(t, { sanchen: J.sanchen.vel, siyou: J.siyou.vel, tube: J.tube.vel }, !c); if (J.tube.hitLimit && t - lim > .3) { lim = t; sound.clank(.35, Math.min(.7, Math.abs(J.tube.hitLimit) / 60)); } if (store.get('snap')) { const k = Math.round((J.sanchen.angle + J.siyou.angle + J.tube.angle) / .98563); if (k !== ticks) { ticks = k; if (app.ins.mech.moving) sound.tick(); } } if (c) shared.uMicro.value = Math.max(0, 1 - app.rig.radius / .9); return c; } });
  store.on('mountains', () => app.dirty()); store.on('ortho', () => app.dirty()); addEventListener('resize', () => app.resize()); addEventListener('orientationchange', () => setTimeout(() => app.resize(), 250)); document.addEventListener('visibilitychange', () => { app.hold = document.hidden; });
  Object.assign(window, { app, store, ui, obs, explode, section, intro, picker, measure, pointer, sound }); store.set('ready', true);
  let part = 0, failed = false; const detail = () => app.loadDetail(f => { part = f; ui.progress(f); }).then(() => { ui.progress(1); if (!q.has('hold') && !q.has('nowarm')) void app.warm(); }).catch(e => { failed = true; console.warn(e); ui.progress(1); ui.toast('精细模型未能载入，已使用基础模型', 5000); }); let entering = false;
  /** 片头开场即是刻度特写，须等中档细节就绪再开演（最多等 20 秒，等不到就用现有模型）。 */
  const enter = async (film_: boolean) => { if (entering) return; entering = true; sound.unlock(); if (film_ && app.ins.tier === 'lo') { bt.classList.remove('ready'); txt.textContent = '细琢纹理'; const t0 = performance.now(); while (app.ins.tier === 'lo' && !failed && performance.now() - t0 < 20000) { bar.style.width = Math.min(100, part * 200) + '%'; await new Promise(r => setTimeout(r, 120)); } } boot.classList.add('off'); setTimeout(() => boot.remove(), 1200); local.set('visited', true); if (film_) intro.play(); };
  app.rig.home(0); app.hold = q.has('hold'); app.start(); setTimeout(() => picker.warm(), 60); bar.style.width = '100%';
  if (q.has('hold') || q.has('enter')) { boot.remove(); await detail(); (window as any).ready = true; return; }
  const seen = local.get('visited', false); bt.append(h('div', { class: 'go' }, h('button', { class: 'm', onclick: () => void enter(!seen) }, '入观'), seen ? h('button', { class: 'l', onclick: () => void enter(true) }, '重看片头') : h('button', { class: 'l', onclick: () => void enter(false) }, '跳过片头，直接进入'), h('p', {}, '建议佩戴耳机。原型为南京紫金山天文台藏明代铜浑仪；内部轴承等无公开资料处为推测性复原。'))); bt.classList.add('ready'); (window as any).ready = true; void detail();
}
addEventListener('unhandledrejection', e => console.error('UNHANDLED', e.reason));
void main();
