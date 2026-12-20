// Touch first: joystick on the left, drag to look on the right, big buttons.
// Keyboard and mouse work too, for playing on a computer.

export type Action = 'interact' | 'light' | 'swing' | 'throw' | 'pause';

/** Run fn as soon as an element is pressed, by finger or mouse, exactly once per press. */
export function press(el: HTMLElement, fn: () => void) {
  let last = 0;
  const go = (e: Event) => { e.preventDefault(); e.stopPropagation(); const now = performance.now(); if (now - last < 250) return; last = now; fn(); };
  el.addEventListener('touchstart', go, { passive: false });
  el.addEventListener('pointerdown', go);
}

export class Controls {
  moveX = 0; moveY = 0;          // strafe right / forward, each -1..1
  lookDX = 0; lookDY = 0;        // radians-ish, consumed by the game each frame
  sprint = false; crouch = false;
  sens = 1;
  readonly touch: boolean;
  enabled = false;
  private actions: Action[] = [];
  private keys = new Set<string>();
  private joyId = -1; private joyX = 0; private joyY = 0;
  private lookId = -1; private lookX = 0; private lookY = 0;
  private base: HTMLElement; private knob: HTMLElement;
  private keySprint = false;
  onPause: () => void = () => {};
  private items: ('soda' | 'decoy' | 'flash' | 'bandage')[] = [];
  /** Queue an item use (from the item buttons or the number keys). */
  pushItem(k: string) { if (this.enabled) this.items.push(k as 'soda'); }
  takeItems() { const a = this.items; this.items = []; return a; }

  constructor(private canvas: HTMLCanvasElement) {
    this.touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    document.body.classList.toggle('touch', this.touch);
    this.base = document.getElementById('joy-base')!; this.knob = document.getElementById('joy-knob')!;
    const left = document.getElementById('zone-left')!, right = document.getElementById('zone-right')!;

    // ---- touch: handled with touch events, which every version of Safari on iPhone and iPad supports ----
    const pad = document.getElementById('touch')!;
    const hasTouch = 'ontouchstart' in window;
    const joyStart = (id: number, x: number, y: number) => {
      this.joyId = id; this.joyX = x; this.joyY = y;
      this.base.style.display = 'block'; this.base.style.left = x + 'px'; this.base.style.top = y + 'px';
      this.knob.style.transform = 'translate(-50%,-50%)';
    };
    const joyMove = (x: number, y: number) => {
      const r = this.base.offsetWidth / 2 || 60;
      let dx = (x - this.joyX) / r, dy = (y - this.joyY) / r;
      const m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      this.moveX = Math.abs(dx) < 0.12 ? 0 : dx; this.moveY = Math.abs(dy) < 0.12 ? 0 : -dy;
      this.knob.style.transform = `translate(calc(-50% + ${dx * r}px), calc(-50% + ${dy * r}px))`;
    };
    const joyEnd = () => { this.joyId = -1; this.moveX = this.moveY = 0; this.base.style.display = 'none'; };
    const lookMove = (x: number, y: number, k: number) => {
      this.lookDX += (x - this.lookX) * k * this.sens; this.lookDY += (y - this.lookY) * k * this.sens;
      this.lookX = x; this.lookY = y;
    };
    if (hasTouch) {
      pad.addEventListener('touchstart', e => {
        if ((e.target as HTMLElement).closest('button')) return;       // buttons look after themselves
        e.preventDefault();
        if (!this.enabled) return;
        for (const t of Array.from(e.changedTouches)) {
          if (t.clientX < innerWidth * 0.45) { if (this.joyId < 0) joyStart(t.identifier, t.clientX, t.clientY); }
          else if (this.lookId < 0) { this.lookId = t.identifier; this.lookX = t.clientX; this.lookY = t.clientY; }
        }
      }, { passive: false });
      pad.addEventListener('touchmove', e => {
        e.preventDefault();
        for (const t of Array.from(e.changedTouches)) {
          if (t.identifier === this.joyId) joyMove(t.clientX, t.clientY);
          else if (t.identifier === this.lookId) lookMove(t.clientX, t.clientY, 0.0052);
        }
      }, { passive: false });
      const end = (e: TouchEvent) => {
        for (const t of Array.from(e.changedTouches)) {
          if (t.identifier === this.joyId) joyEnd();
          else if (t.identifier === this.lookId) this.lookId = -1;
        }
        // if the fingers are all gone, nothing can still be held
        if (e.touches.length === 0) { if (this.joyId >= 0) joyEnd(); this.lookId = -1; }
      };
      pad.addEventListener('touchend', end); pad.addEventListener('touchcancel', end);
    }
    // a mouse or trackpad can drag the joystick too (and is the only input where touch events do not exist)
    const MOUSE = -2;
    left.addEventListener('pointerdown', e => { if ((hasTouch && e.pointerType === 'touch') || this.joyId >= 0 || !this.enabled) return; joyStart(MOUSE, e.clientX, e.clientY); try { left.setPointerCapture(e.pointerId); } catch { /* fine without */ } });
    left.addEventListener('pointermove', e => { if (this.joyId === MOUSE && !(hasTouch && e.pointerType === 'touch')) joyMove(e.clientX, e.clientY); });
    const mouseUp = (e: PointerEvent) => { if (this.joyId === MOUSE && !(hasTouch && e.pointerType === 'touch')) joyEnd(); };
    left.addEventListener('pointerup', mouseUp); left.addEventListener('pointercancel', mouseUp);
    void right;

    // buttons: a touch presses at once; a mouse click works too
    const btn = (id: string, fn: () => void) => {
      const el = document.getElementById(id); if (!el) return;
      press(el, () => { if (this.enabled || id === 'btn-pause') fn(); });
    };
    btn('btn-use', () => this.actions.push('interact'));
    btn('btn-light', () => this.actions.push('light'));
    btn('btn-swing', () => this.actions.push('swing'));
    btn('btn-throw', () => this.actions.push('throw'));
    btn('btn-pause', () => this.onPause());
    btn('btn-sprint', () => { this.sprint = !this.sprint; if (this.sprint) this.crouch = false; });
    btn('btn-crouch', () => { this.crouch = !this.crouch; if (this.crouch) this.sprint = false; });

    // keyboard + mouse
    addEventListener('keydown', e => {
      if (e.repeat || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (e.code === 'Escape' || e.code === 'KeyP') this.onPause();
      if (!this.enabled) return;
      if (e.code === 'KeyE' || e.code === 'Space') this.actions.push('interact');
      if (e.code === 'KeyF') this.actions.push('light');
      if (e.code === 'KeyC' || e.code === 'ControlLeft') { this.crouch = !this.crouch; if (this.crouch) this.sprint = false; }
      if (e.code === 'KeyQ') this.actions.push('throw');
      const n = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
      if (n >= 0) this.items.push((['soda', 'decoy', 'flash', 'bandage'] as const)[n]);
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    canvas.addEventListener('click', () => { if (!this.touch && this.enabled && document.pointerLockElement !== canvas) canvas.requestPointerLock?.(); });
    right.addEventListener('click', () => { if (!this.touch && this.enabled && document.pointerLockElement !== canvas) canvas.requestPointerLock?.(); });
    addEventListener('mousemove', e => {
      if (document.pointerLockElement !== canvas || !this.enabled) return;
      this.lookDX += e.movementX * 0.0023 * this.sens; this.lookDY += e.movementY * 0.0023 * this.sens;
    });
    addEventListener('mousedown', e => {
      if (document.pointerLockElement !== canvas || !this.enabled) return;
      this.actions.push(e.button === 2 ? 'throw' : 'swing');
    });
    addEventListener('contextmenu', e => e.preventDefault());
  }

  /** Read the keyboard into the same move values the joystick uses. */
  poll() {
    if (this.joyId < 0) {
      const k = this.keys;
      const x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
      const y = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
      const m = Math.hypot(x, y) || 1;
      this.moveX = x / m; this.moveY = y / m;
      const ks = k.has('ShiftLeft') || k.has('ShiftRight');
      if (ks) { this.sprint = true; this.crouch = false; } else if (this.keySprint) this.sprint = false;
      this.keySprint = ks;
    }
  }

  /** One line describing what the controls are doing, for the diagnostic readout. */
  debug() { return `touch:${this.touch} on:${this.enabled} joy:${this.joyId >= 0 || this.joyId === -2 ? 'held' : 'free'} move:${this.moveX.toFixed(2)},${this.moveY.toFixed(2)} look:${this.lookId >= 0 ? 'held' : 'free'}`; }

  takeActions(): Action[] { const a = this.actions; this.actions = []; return a; }
  takeLook(): [number, number] { const r: [number, number] = [this.lookDX, this.lookDY]; this.lookDX = this.lookDY = 0; return r; }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) {
      this.moveX = this.moveY = 0; this.lookDX = this.lookDY = 0; this.joyId = -1; this.lookId = -1; this.base.style.display = 'none';
      if (document.pointerLockElement) document.exitPointerLock?.();
    }
  }
}
