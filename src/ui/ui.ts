// Menus and the heads-up display. Plain DOM over the 3D canvas.

export type Quality = 'auto' | 'low' | 'medium' | 'high';
export interface Settings { volume: number; sens: number; size: number; quality: Quality; tutorialDone: boolean }

import { press } from '../input/controls';

const KEY = 'bobbys-school-settings-v1';
export function loadSettings(): Settings {
  const d: Settings = { volume: 0.8, sens: 1, size: 1, quality: 'auto', tutorialDone: false };
  try { Object.assign(d, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* private mode: use defaults */ }
  return d;
}
export function saveSettings(s: Settings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ } }

const $ = (id: string) => document.getElementById(id)!;

export class UI {
  /** Menu buttons call this with their data-go value. */
  onCommand: (cmd: string) => void = () => {};
  onSettings: (s: Settings) => void = () => {};
  onItem: (kind: string) => void = () => {};
  onPower: (kind: string) => void = () => {};
  private mapBg: HTMLCanvasElement | null = null;
  current = 'load';
  private back: string[] = [];
  private toastTimer = 0;
  private cache: Record<string, string | number | boolean> = {};

  constructor(readonly settings: Settings) {
    document.querySelectorAll<HTMLElement>('[data-go]').forEach(el => el.addEventListener('click', () => {
      const go = el.dataset.go!;
      if (go === 'back') this.show(this.back.pop() || 'menu', false);
      else this.onCommand(go);
    }));
    // settings
    const bind = (id: string, key: 'volume' | 'sens' | 'size') => {
      const el = $(id) as HTMLInputElement; el.value = String(settings[key]);
      el.addEventListener('input', () => { settings[key] = Number(el.value); this.applySettings(); });
    };
    bind('set-volume', 'volume'); bind('set-sens', 'sens'); bind('set-size', 'size');
    $('set-quality').querySelectorAll<HTMLElement>('button').forEach(b => b.addEventListener('click', () => { settings.quality = b.dataset.q as Quality; this.applySettings(); }));
    this.applySettings();
    // film grain texture
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
    const img = g.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
    g.putImageData(img, 0, 0);
    $('fx-grain').style.backgroundImage = `url(${c.toDataURL()})`;
    if ((navigator as any).standalone || matchMedia('(display-mode: standalone)').matches || !/iPhone|iPad|iPod/.test(navigator.userAgent)) $('install-tip').classList.add('hidden');
    document.querySelectorAll<HTMLElement>('[data-item]').forEach(el => press(el, () => this.onItem(el.dataset.item!)));
    document.querySelectorAll<HTMLElement>('[data-power]').forEach(el => press(el, () => this.onPower(el.dataset.power!)));
    // lives and fuses
    $('lives').innerHTML = '<i></i><i></i><i></i>'; $('fuses').innerHTML = '<i></i><i></i><i></i>';
  }

  applySettings() {
    const s = this.settings;
    document.documentElement.style.setProperty('--cs', String(s.size));
    $('set-quality').querySelectorAll<HTMLElement>('button').forEach(b => b.classList.toggle('sel', b.dataset.q === s.quality));
    saveSettings(s); this.onSettings(s);
  }

  show(name: string | null, remember = true) {
    if (remember && this.current && name && (name === 'how' || name === 'settings' || name === 'notes')) this.back.push(this.current);
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('show'));
    if (name) $('s-' + name).classList.add('show');
    this.current = name || '';
  }
  setLoad(p: number, text: string) { $('load-bar').style.width = Math.round(p * 100) + '%'; $('load-text').textContent = text; }
  text(id: string, t: string) { $(id).textContent = t; }
  el(id: string) { return $(id); }

  // ---------------------------------------------------------------- HUD
  hud(on: boolean, bobby = false) {
    $('hud').classList.toggle('hidden', !on); $('touch').classList.toggle('hidden', !on);
    document.body.classList.toggle('bobby', bobby);
    if (!on) { this.peek(null); document.body.classList.remove('protected', 'danger', 'smashwarn', 'blind'); }
    this.cache = {};
  }
  private set(key: string, v: string | number | boolean): boolean { if (this.cache[key] === v) return false; this.cache[key] = v; return true; }

  lives(n: number, show: boolean) {
    if (!this.set('lives', show ? n : -1)) return;
    $('lives').style.visibility = show ? 'visible' : 'hidden';
    $('lives').querySelectorAll('i').forEach((el, i) => el.classList.toggle('off', i >= n));
  }
  fuses(n: number) { if (this.set('fuses', n)) $('fuses').querySelectorAll('i').forEach((el, i) => el.classList.toggle('on', i < n)); }
  mate(html: string) { if (this.set('mate', html)) { $('mate').classList.toggle('hidden', !html); $('mate').innerHTML = html; } }
  banner(html: string) { if (this.set('banner', html)) { $('banner').classList.toggle('hidden', !html); $('banner').innerHTML = html; } }
  eye(level: number, hot: boolean) {
    const k = level < 0.08 && !hot ? 0 : hot ? 2 : 1;
    if (this.set('eye', k)) { $('eye').classList.toggle('hidden', k === 0); $('eye').classList.toggle('hot', k === 2); }
    if (k) ($('eye').firstElementChild as HTMLElement).style.transform = `scale(${0.5 + Math.min(1, level) * 0.9})`;
  }
  meter(id: 'm-safe' | 'm-breath' | 'm-stam', frac: number, show: boolean, label?: string) {
    const el = $(id);
    if (this.set(id + 'v', show)) el.classList.toggle('hidden', !show);
    if (!show) return;
    const q = Math.round(frac * 100);
    if (this.set(id + 'f', q)) (el.querySelector('i') as HTMLElement).style.transform = `scaleX(${Math.max(0, Math.min(1, frac))})`;
    if (label !== undefined && this.set(id + 'l', label)) el.querySelector('span')!.textContent = label;
    if (id === 'm-stam' && this.set('stamlow', frac < 0.25)) el.classList.toggle('low', frac < 0.25);
  }
  useButton(label: string, ready: boolean) {
    if (this.set('useL', label || 'USE')) $('btn-use').textContent = (label || 'USE').toUpperCase();
    if (this.set('useR', ready)) $('btn-use').classList.toggle('ready', ready);
    const p = ready ? `E — ${label}` : '';
    if (this.set('prompt', p)) { $('prompt').classList.toggle('hidden', !p); $('prompt').textContent = p; }
  }
  toggle(id: string, cls: string, on: boolean) { if (this.set(id + cls, on)) $(id).classList.toggle(cls, on); }
  bodyClass(cls: string, on: boolean) { if (this.set('body' + cls, on)) document.body.classList.toggle(cls, on); }

  items(inv: Record<string, number>) {
    for (const k in inv) {
      if (!this.set('item' + k, inv[k])) continue;
      const el = document.querySelector<HTMLElement>(`[data-item=${k}]`)!;
      el.classList.toggle('hidden', inv[k] <= 0); el.querySelector('i')!.textContent = String(inv[k]);
    }
  }
  caption(text: string) { if (this.set('caption', text)) { const c = $('caption'); c.classList.toggle('hidden', !text); c.textContent = text; if (text) { c.style.animation = 'none'; void c.offsetWidth; c.style.animation = ''; } } }
  noise(level: number, show: boolean) {
    if (this.set('noiseShow', show)) $('noise').classList.toggle('hidden', !show);
    if (!this.set('noise', level)) return;
    $('noise').classList.toggle('loud', level >= 3);
    $('noise').querySelectorAll('i').forEach((el, i) => el.classList.toggle('on', i < level));
  }

  /** Versus, Bobby only: how many patches he holds and whether a power can be used. */
  powers(charge: number, cost: number, usable: boolean) {
    if (this.set('charge', charge)) $('charge').textContent = `PATCHES ${Math.min(charge, cost)}/${cost}` + (charge > cost ? ` +${charge - cost}` : '');
    if (this.set('powerReady', usable)) document.querySelectorAll('[data-power]').forEach(el => { el.classList.toggle('ready', usable); el.classList.toggle('cool', !usable); });
  }
  /** Versus, Bobby only: a plan of the school with his position, the patches, and (while marked) the hiders. */
  minimap(rooms: { x0: number; z0: number; x1: number; z1: number; safe: boolean; kind: string }[], me: { x: number; z: number; yaw: number }, patches: { x: number; z: number }[], hiders: { x: number; z: number }[] | null, secs: number) {
    const cv = $('minimap') as HTMLCanvasElement, W = cv.width, H = cv.height, k = W / 114, ox = 1, oz = 23;
    const X = (x: number) => (x + ox) * k, Z = (z: number) => (z + oz) * k;
    if (!this.mapBg) {
      const bg = (this.mapBg = document.createElement('canvas')); bg.width = W; bg.height = H;
      const g = bg.getContext('2d')!;
      for (const r of rooms) {
        g.fillStyle = r.safe ? 'rgba(57,255,136,.28)' : r.kind === 'hall' || r.kind === 'tunnel' || r.kind === 'stair' ? 'rgba(232,226,208,.2)' : r.kind === 'exit' ? 'rgba(255,60,30,.4)' : 'rgba(232,226,208,.09)';
        g.fillRect(X(r.x0), Z(r.z0), (r.x1 - r.x0) * k, (r.z1 - r.z0) * k);
        g.strokeStyle = 'rgba(232,226,208,.35)'; g.lineWidth = 1; g.strokeRect(X(r.x0) + 0.5, Z(r.z0) + 0.5, (r.x1 - r.x0) * k, (r.z1 - r.z0) * k);
      }
    }
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, W, H); g.drawImage(this.mapBg, 0, 0);
    g.fillStyle = '#ff7a1a'; for (const p of patches) g.fillRect(X(p.x) - 3, Z(p.z) - 3, 6, 6);
    if (hiders) {
      const pulse = 6 + Math.sin(performance.now() / 120) * 3;
      for (const h of hiders) { g.fillStyle = '#ffffff'; g.beginPath(); g.arc(X(h.x), Z(h.z), 5, 0, 7); g.fill(); g.strokeStyle = '#ff2a1a'; g.lineWidth = 3; g.beginPath(); g.arc(X(h.x), Z(h.z), 5 + pulse, 0, 7); g.stroke(); }
      g.fillStyle = '#ff2a1a'; g.font = 'bold 22px sans-serif'; g.fillText(`MARKED ${Math.ceil(secs)}s`, 8, H - 10);
    }
    // Bobby: an arrow pointing the way he faces
    g.save(); g.translate(X(me.x), Z(me.z)); g.rotate(-me.yaw);
    g.fillStyle = '#ffd23a'; g.beginPath(); g.moveTo(0, -11); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath(); g.fill(); g.restore();
  }

  toast(msg: string, kind: '' | 'bad' | 'good' = '', secs = 3.2) {
    const t = $('toast');
    t.textContent = msg; t.className = kind; t.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.add('hidden'), secs * 1000);
  }
  peek(kind: string | null) { if (this.set('peek', kind || '')) $('peek').className = kind ? 'on ' + kind : ''; }
  flash() { const f = $('fx-flash'); f.classList.remove('hit'); void f.offsetWidth; f.classList.add('hit'); }
  /** A ring at the edge of the screen in the direction of a noise (used when you play as Bobby). angle: 0 = ahead, positive = right. */
  ping(angle: number) {
    const el = document.createElement('i');
    const x = 50 + Math.sin(angle) * 44, y = 50 - Math.cos(angle) * 40;
    el.style.left = x + '%'; el.style.top = y + '%';
    $('pings').appendChild(el); setTimeout(() => el.remove(), 1300);
  }
}
