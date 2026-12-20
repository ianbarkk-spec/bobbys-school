// Every texture in the game is painted here on a canvas at load time. Nothing is downloaded.
import * as THREE from 'three';
import { Rng } from '../sim/geom';

type Paint = (g: CanvasRenderingContext2D, s: number, r: Rng) => void;

function tex(size: number, seed: number, paint: Paint, repeat = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  paint(g, size, new Rng(seed));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 2;
  return t;
}

function noise(g: CanvasRenderingContext2D, s: number, r: Rng, n: number, a: number, dark = true) {
  for (let i = 0; i < n; i++) {
    const v = dark ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${r.range(0, a)})`;
    const w = r.range(1, 4);
    g.fillRect(r.range(0, s), r.range(0, s), w, w);
  }
}
function stains(g: CanvasRenderingContext2D, s: number, r: Rng, n: number, color = '20,16,8', a = 0.22) {
  for (let i = 0; i < n; i++) {
    const x = r.range(0, s), y = r.range(0, s), rad = r.range(s * 0.05, s * 0.25);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(${color},${r.range(a * 0.4, a)})`); gr.addColorStop(1, `rgba(${color},0)`);
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
}
function crack(g: CanvasRenderingContext2D, r: Rng, x: number, y: number, len: number, w = 1.2, color = 'rgba(15,12,10,0.75)') {
  g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(x, y);
  let a = r.range(0, Math.PI * 2);
  for (let i = 0; i < len; i++) {
    a += r.range(-0.7, 0.7); x += Math.cos(a) * 7; y += Math.sin(a) * 7; g.lineTo(x, y);
    if (r.chance(0.12)) { g.stroke(); crack(g, r, x, y, len / 3, w * 0.7, color); g.beginPath(); g.moveTo(x, y); }
  }
  g.stroke();
}

export interface Textures {
  plaster: THREE.Texture; concrete: THREE.Texture; lino: THREE.Texture; hallFloor: THREE.Texture; wood: THREE.Texture;
  gymFloor: THREE.Texture; ceiling: THREE.Texture; locker: THREE.Texture; crate: THREE.Texture; tile: THREE.Texture;
  rust: THREE.Texture; grass: THREE.Texture; door: THREE.Texture; fur: THREE.Texture;
}

export function makeTextures(): Textures {
  return {
    // walls: dirty cream above, institutional green below, one tile = one storey
    plaster: tex(256, 1, (g, s, r) => {
      g.fillStyle = '#b9b29a'; g.fillRect(0, 0, s, s);
      g.fillStyle = '#5f7462'; g.fillRect(0, s * 0.62, s, s * 0.38);
      g.fillStyle = '#39463a'; g.fillRect(0, s * 0.61, s, 5);
      g.fillStyle = '#2b2a26'; g.fillRect(0, s - 9, s, 9);
      noise(g, s, r, 2600, 0.12); stains(g, s, r, 9); stains(g, s, r, 4, '70,50,20', 0.18);
      for (let i = 0; i < 3; i++) crack(g, r, r.range(0, s), r.range(0, s * 0.6), 9);
      // water streaks from the ceiling
      for (let i = 0; i < 7; i++) {
        const x = r.range(0, s), h = r.range(30, 140);
        const gr = g.createLinearGradient(0, 0, 0, h);
        gr.addColorStop(0, 'rgba(40,34,20,0.35)'); gr.addColorStop(1, 'rgba(40,34,20,0)');
        g.fillStyle = gr; g.fillRect(x, 0, r.range(3, 10), h);
      }
    }),
    concrete: tex(256, 2, (g, s, r) => {
      g.fillStyle = '#6d6a66'; g.fillRect(0, 0, s, s);
      g.strokeStyle = 'rgba(25,24,22,0.7)'; g.lineWidth = 3;
      for (let y = 0; y < 4; y++) {
        g.beginPath(); g.moveTo(0, y * 64); g.lineTo(s, y * 64); g.stroke();
        for (let x = 0; x < 2; x++) { const xx = x * 128 + (y % 2) * 64; g.beginPath(); g.moveTo(xx, y * 64); g.lineTo(xx, y * 64 + 64); g.stroke(); }
      }
      noise(g, s, r, 3500, 0.18); stains(g, s, r, 10, '10,10,8', 0.35); stains(g, s, r, 3, '90,45,15', 0.25);
    }),
    lino: tex(256, 3, (g, s, r) => {
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const v = (x + y) % 2 ? 118 : 96, j = r.range(-8, 8);
        g.fillStyle = `rgb(${v + j},${v + j - 4},${v + j - 14})`; g.fillRect(x * 64, y * 64, 64, 64);
        if (r.chance(0.12)) { g.fillStyle = 'rgba(20,18,14,0.55)'; g.fillRect(x * 64 + r.range(0, 30), y * 64 + r.range(0, 30), r.range(10, 34), r.range(10, 34)); }
      }
      g.strokeStyle = 'rgba(20,18,16,0.6)'; g.lineWidth = 2;
      for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, s); g.moveTo(0, i * 64); g.lineTo(s, i * 64); g.stroke(); }
      noise(g, s, r, 2500, 0.16); stains(g, s, r, 8);
    }),
    hallFloor: tex(256, 4, (g, s, r) => {
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const j = r.range(-7, 7);
        g.fillStyle = `rgb(${122 + j},${110 + j},${88 + j})`; g.fillRect(x * 64, y * 64, 64, 64);
      }
      g.fillStyle = '#5a3a2c'; g.fillRect(0, 0, s, 20); g.fillRect(0, s - 20, s, 20);
      g.strokeStyle = 'rgba(20,18,16,0.5)'; g.lineWidth = 2;
      for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, s); g.moveTo(0, i * 64); g.lineTo(s, i * 64); g.stroke(); }
      noise(g, s, r, 3000, 0.16); stains(g, s, r, 10);
      for (let i = 0; i < 2; i++) crack(g, r, r.range(0, s), r.range(0, s), 8, 1);
    }),
    wood: tex(128, 5, (g, s, r) => {
      g.fillStyle = '#7a5a3a'; g.fillRect(0, 0, s, s);
      for (let i = 0; i < 60; i++) { g.strokeStyle = `rgba(40,25,10,${r.range(0.05, 0.3)})`; g.lineWidth = r.range(0.5, 2); const y = r.range(0, s); g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(s / 3, y + r.range(-4, 4), s * 2 / 3, y + r.range(-4, 4), s, y); g.stroke(); }
      noise(g, s, r, 500, 0.2); stains(g, s, r, 3);
    }),
    gymFloor: tex(256, 6, (g, s, r) => {
      for (let y = 0; y < 16; y++) {
        const j = r.range(-10, 10);
        g.fillStyle = `rgb(${150 + j},${108 + j},${62 + j})`; g.fillRect(0, y * 16, s, 16);
        g.fillStyle = 'rgba(30,18,8,0.5)'; g.fillRect(0, y * 16, s, 1);
        const x = r.range(0, s); g.fillRect(x, y * 16, 1, 16);
      }
      noise(g, s, r, 1500, 0.14); stains(g, s, r, 6);
    }),
    ceiling: tex(256, 7, (g, s, r) => {
      g.fillStyle = '#9b988c'; g.fillRect(0, 0, s, s);
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const j = r.range(-12, 6);
        g.fillStyle = r.chance(0.07) ? '#0c0b0a' : `rgb(${150 + j},${147 + j},${134 + j})`;
        g.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
      }
      noise(g, s, r, 3000, 0.14); stains(g, s, r, 12, '60,40,10', 0.4);
    }),
    // one locker door per tile
    locker: tex(128, 8, (g, s, r) => {
      g.fillStyle = '#4b6170'; g.fillRect(0, 0, s, s);
      g.fillStyle = '#3a4c58'; g.fillRect(4, 4, s - 8, s - 8);
      g.fillStyle = '#51697a'; g.fillRect(8, 8, s - 16, s - 16);
      g.fillStyle = '#1b2227'; for (let i = 0; i < 5; i++) g.fillRect(28, 18 + i * 7, s - 56, 3);
      g.fillStyle = '#c9c9c0'; g.fillRect(s - 26, 62, 8, 14);
      noise(g, s, r, 600, 0.2); stains(g, s, r, 4, '110,50,15', 0.45);
      g.fillStyle = '#12161a'; g.fillRect(0, 0, 2, s); g.fillRect(s - 2, 0, 2, s);
    }),
    crate: tex(128, 9, (g, s, r) => {
      g.fillStyle = '#6b5234'; g.fillRect(0, 0, s, s);
      g.strokeStyle = '#3b2a17'; g.lineWidth = 3;
      for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(0, i * 32); g.lineTo(s, i * 32); g.stroke(); }
      g.lineWidth = 10; g.strokeRect(5, 5, s - 10, s - 10);
      g.beginPath(); g.moveTo(8, 8); g.lineTo(s - 8, s - 8); g.stroke();
      noise(g, s, r, 700, 0.22);
    }),
    tile: tex(128, 10, (g, s, r) => {
      g.fillStyle = '#9aa39f'; g.fillRect(0, 0, s, s);
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const j = r.range(-10, 10); g.fillStyle = `rgb(${165 + j},${176 + j},${170 + j})`; g.fillRect(x * 16 + 1, y * 16 + 1, 14, 14);
        if (r.chance(0.06)) { g.fillStyle = '#2a2c2a'; g.fillRect(x * 16 + 1, y * 16 + 1, 14, 14); }
      }
      noise(g, s, r, 800, 0.2); stains(g, s, r, 6, '40,50,20', 0.4);
    }),
    rust: tex(128, 11, (g, s, r) => {
      g.fillStyle = '#5b4a40'; g.fillRect(0, 0, s, s);
      stains(g, s, r, 14, '140,60,20', 0.6); stains(g, s, r, 8, '20,15,12', 0.5); noise(g, s, r, 1200, 0.25);
      g.fillStyle = 'rgba(15,12,10,0.6)'; for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(12 + i * 21, 10, 3, 0, 7); g.arc(12 + i * 21, s - 10, 3, 0, 7); g.fill(); }
    }),
    grass: tex(128, 12, (g, s, r) => {
      g.fillStyle = '#10180f'; g.fillRect(0, 0, s, s);
      for (let i = 0; i < 1500; i++) { g.strokeStyle = `rgba(${r.int(40)},${40 + r.int(50)},${r.int(30)},0.6)`; const x = r.range(0, s), y = r.range(0, s); g.beginPath(); g.moveTo(x, y); g.lineTo(x + r.range(-2, 2), y - r.range(2, 6)); g.stroke(); }
    }),
    door: tex(128, 13, (g, s, r) => {
      g.fillStyle = '#6a4a30'; g.fillRect(0, 0, s, s);
      for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(30,18,8,${r.range(0.05, 0.3)})`; const x = r.range(0, s); g.beginPath(); g.moveTo(x, 0); g.lineTo(x + r.range(-3, 3), s); g.stroke(); }
      g.strokeStyle = 'rgba(25,15,8,0.7)'; g.lineWidth = 3; g.strokeRect(14, 10, s - 28, 42); g.strokeRect(14, 62, s - 28, 56);
      g.fillStyle = '#1c2224'; g.fillRect(40, 16, s - 80, 30);
      g.fillStyle = '#b9b08a'; g.beginPath(); g.arc(s - 18, 66, 5, 0, 7); g.fill();
      noise(g, s, r, 500, 0.2); stains(g, s, r, 3);
    }),
    fur: tex(128, 14, (g, s, r) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, s, s);
      for (let i = 0; i < 900; i++) {
        g.strokeStyle = `rgba(${r.chance(0.5) ? '90,30,0' : '255,220,170'},${r.range(0.1, 0.45)})`; g.lineWidth = r.range(1, 2.5);
        const x = r.range(0, s), y = r.range(0, s); g.beginPath(); g.moveTo(x, y); g.lineTo(x + r.range(-3, 3), y + r.range(4, 12)); g.stroke();
      }
      stains(g, s, r, 6, '70,25,0', 0.5);
    }),
  };
}

/** Text painted on a transparent canvas (graffiti, signs). */
export function textTexture(lines: { text: string; color: string; font: string; x?: number; y: number; rot?: number }[], w: number, h: number, bg?: string, glow?: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const l of lines) {
    g.save(); g.translate(l.x ?? w / 2, l.y); g.rotate(l.rot ?? 0);
    g.font = l.font; g.fillStyle = l.color;
    if (glow) { g.shadowColor = glow; g.shadowBlur = 12; }
    g.fillText(l.text, 0, 0); g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 2;
  return t;
}

/** Scrawled wall writing with drips. */
export function graffitiTexture(text: string, color: string, seed: number): THREE.CanvasTexture {
  const r = new Rng(seed), w = 512, h = 192;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.font = `bold ${r.int(20) + 74}px "Chalkduster","Marker Felt","Comic Sans MS",cursive`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.translate(w / 2, h / 2 - 10); g.rotate(r.range(-0.08, 0.08));
  g.lineJoin = 'round'; g.strokeStyle = color; g.fillStyle = color; g.globalAlpha = 0.85;
  g.lineWidth = 5; g.strokeText(text, 0, 0, w - 30); g.fillText(text, 0, 0, w - 30);
  g.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 0; i < 9; i++) { g.globalAlpha = r.range(0.3, 0.7); g.fillRect(r.range(40, w - 40), h / 2, r.range(2, 5), r.range(20, 80)); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A jagged crack / dark hole decal. */
export function crackTexture(seed: number, hole: boolean): THREE.CanvasTexture {
  const r = new Rng(seed), s = 256;
  const c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d')!;
  if (hole) {
    g.fillStyle = '#020202'; g.beginPath();
    for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2, rad = s * r.range(0.3, 0.46); g.lineTo(s / 2 + Math.cos(a) * rad, s / 2 + Math.sin(a) * rad * 0.95); }
    g.closePath(); g.fill();
    g.strokeStyle = 'rgba(60,50,40,0.9)'; g.lineWidth = 6; g.stroke();
  }
  for (let i = 0; i < (hole ? 5 : 4); i++) crack(g, r, s / 2 + r.range(-30, 30), s / 2 + r.range(-30, 30), 14, 2.2, 'rgba(8,6,5,0.9)');
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
