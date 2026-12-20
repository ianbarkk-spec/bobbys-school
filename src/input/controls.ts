// Touch first: joystick on the left, drag to look on the right, big buttons.
// Keyboard and mouse work too, for playing on a computer.

export type Action = 'interact' | 'light' | 'swing' | 'throw' | 'pause';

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

    left.addEventListener('pointerdown', e => {
      if (this.joyId >= 0) return;
      this.joyId = e.pointerId; this.joyX = e.clientX; this.joyY = e.clientY;
      left.setPointerCapture(e.pointerId);
      this.base.style.display = 'block';
      this.base.style.left = e.clientX + 'px'; this.base.style.top = e.clientY + 'px';
      this.knob.style.transform = 'translate(-50%,-50%)';
    });
    left.addEventListener('pointermove', e => {
      if (e.pointerId !== this.joyId) return;
      const r = this.base.offsetWidth / 2 || 60;
      let dx = (e.clientX - this.joyX) / r, dy = (e.clientY - this.joyY) / r;
      const m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      this.moveX = Math.abs(dx) < 0.12 ? 0 : dx; this.moveY = Math.abs(dy) < 0.12 ? 0 : -dy;
      this.knob.style.transform = `translate(calc(-50% + ${dx * r}px), calc(-50% + ${dy * r}px))`;
    });
    const joyEnd = (e: PointerEvent) => {
      if (e.pointerId !== this.joyId) return;
      this.joyId = -1; this.moveX = this.moveY = 0; this.base.style.display = 'none';
    };
    left.addEventListener('pointerup', joyEnd); left.addEventListener('pointercancel', joyEnd);

    right.addEventListener('pointerdown', e => {
      if (!this.touch) return;
      if (this.lookId >= 0) return;
      this.lookId = e.pointerId; this.lookX = e.clientX; this.lookY = e.clientY; right.setPointerCapture(e.pointerId);
    });
    right.addEventListener('pointermove', e => {
      if (e.pointerId !== this.lookId) return;
      this.lookDX += (e.clientX - this.lookX) * 0.0052 * this.sens; this.lookDY += (e.clientY - this.lookY) * 0.0052 * this.sens;
      this.lookX = e.clientX; this.lookY = e.clientY;
    });
    const lookEnd = (e: PointerEvent) => { if (e.pointerId === this.lookId) this.lookId = -1; };
    right.addEventListener('pointerup', lookEnd); right.addEventListener('pointercancel', lookEnd);

    // buttons
    const btn = (id: string, fn: () => void) => {
      const el = document.getElementById(id); if (!el) return;
      el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); if (this.enabled || id === 'btn-pause') fn(); });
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
