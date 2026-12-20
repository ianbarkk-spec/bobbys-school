// Multi-device play over WebRTC (PeerJS). One device hosts and gets a short room code,
// up to two others type it in. No accounts and no game server: the devices talk directly.
import type { DataConnection, Peer } from 'peerjs';

export type ChanState = 'open' | 'lost' | 'closed' | 'notfound' | 'error';

/** A two-way channel to one other device. */
export interface Chan {
  send(msg: unknown): void;
  close(): void;
  onmsg: (msg: any) => void;
  onstate: (s: ChanState, info?: string) => void;
  readonly isOpen: boolean;
}
/** The host's room: a new Chan arrives for every device that joins. */
export interface Room {
  readonly code: string;
  onguest: (c: Chan) => void;
  onstate: (s: 'ready' | 'taken' | 'error', info?: string) => void;
  close(): void;
}

const PREFIX = 'bobbys-school-v2-';
/** Room codes are 5 digits: quick to read out and type on a phone's number pad. */
export function makeCode(): string {
  let s = '';
  for (let i = 0; i < 5; i++) s += Math.floor(Math.random() * 10);
  return s;
}
export const cleanCode = (s: string) => s.replace(/[^0-9]/g, '').slice(0, 5);
/** Identifies this device to the host, so it gets its own character back after a dropped connection. */
export function deviceId(): string {
  try {
    let id = sessionStorage.getItem('bobby-device');
    if (!id) { id = Math.random().toString(36).slice(2, 10); sessionStorage.setItem('bobby-device', id); }
    return id;
  } catch { return Math.random().toString(36).slice(2, 10); }
}

const LOCAL = new URLSearchParams(location.search).has('local');   // same-browser transport, used for testing

export function hostRoom(code: string): Room { return LOCAL ? new LocalRoom(code) : new PeerRoom(code); }
export function joinRoom(code: string): Chan { return LOCAL ? new LocalJoin(code) : new PeerJoin(code); }

/** Shared behaviour: a heartbeat, so a silent drop is noticed within a few seconds. */
abstract class BaseChan implements Chan {
  onmsg: (msg: any) => void = () => {};
  onstate: (s: ChanState, info?: string) => void = () => {};
  isOpen = false; protected closed = false;
  private lastRx = 0; private timer = 0;
  constructor() {
    this.timer = window.setInterval(() => {
      if (!this.isOpen) return;
      this.raw({ t: 'hb' });
      if (performance.now() - this.lastRx > 6000) this.dropped();
    }, 1000);
  }
  protected abstract raw(msg: unknown): void;
  protected abstract dropped(): void;
  protected abstract shutdown(): void;
  send(msg: unknown) { if (this.isOpen) this.raw(msg); }
  protected rx(msg: any) { this.lastRx = performance.now(); if (msg && msg.t !== 'hb') this.onmsg(msg); }
  protected opened() { this.isOpen = true; this.lastRx = performance.now(); this.onstate('open'); }
  close() { if (this.closed) return; this.closed = true; this.isOpen = false; clearInterval(this.timer); this.shutdown(); }
}

// ------------------------------------------------------------------ PeerJS
class PeerRoom implements Room {
  onguest: (c: Chan) => void = () => {};
  onstate: (s: 'ready' | 'taken' | 'error', info?: string) => void = () => {};
  private peer: Peer | null = null; private closed = false;
  constructor(readonly code: string) { void this.start(); }
  private async start() {
    try {
      const { Peer } = await import('peerjs');
      if (this.closed) return;
      const peer = (this.peer = new Peer(PREFIX + this.code));
      peer.on('open', () => this.onstate('ready'));
      peer.on('connection', c => this.onguest(new PeerGuestChan(c)));
      peer.on('disconnected', () => { if (!this.closed && !peer.destroyed) { try { peer.reconnect(); } catch { /* ignore */ } } });
      peer.on('error', (e: any) => { if (this.closed) return; if (e.type === 'unavailable-id') this.onstate('taken'); else if (!peer.open) this.onstate('error', e.type || String(e)); });
    } catch (e) { this.onstate('error', String(e)); }
  }
  close() { this.closed = true; try { this.peer?.destroy(); } catch { /* ignore */ } }
}

/** The host's end of a connection to one guest. If it drops, the guest dials in again and a new Chan arrives. */
class PeerGuestChan extends BaseChan {
  constructor(private conn: DataConnection) {
    super();
    conn.on('open', () => this.opened());
    conn.on('data', d => this.rx(d));
    conn.on('close', () => this.dropped());
    conn.on('error', () => this.dropped());
  }
  protected raw(msg: unknown) { try { this.conn.send(msg); } catch { /* the heartbeat will notice */ } }
  protected dropped() { if (this.closed) return; const was = this.isOpen; this.isOpen = false; try { this.conn.close(); } catch { /* ignore */ } if (was) this.onstate('lost'); }
  protected shutdown() { try { this.conn.close(); } catch { /* ignore */ } }
}

/** The joining device. Keeps redialling the same code for a minute if the connection drops. */
class PeerJoin extends BaseChan {
  private peer: Peer | null = null; private conn: DataConnection | null = null;
  private retryUntil = 0; private retryTimer = 0;
  constructor(private code: string) { super(); void this.start(); }
  private async start() {
    try {
      const { Peer } = await import('peerjs');
      if (this.closed) return;
      const peer = (this.peer = new Peer());
      peer.on('open', () => this.connect());
      peer.on('disconnected', () => { if (!this.closed && !peer.destroyed) { try { peer.reconnect(); } catch { /* ignore */ } } });
      peer.on('error', (e: any) => {
        if (this.closed) return;
        if (this.retryUntil) this.scheduleRetry();
        else if (e.type === 'peer-unavailable') this.onstate('notfound');
        else if (!this.isOpen) this.onstate('error', e.type || String(e));
      });
    } catch (e) { this.onstate('error', String(e)); }
  }
  private connect() {
    if (this.closed || !this.peer || this.peer.destroyed) return;
    if (this.peer.disconnected) { try { this.peer.reconnect(); } catch { /* ignore */ } }
    const c = (this.conn = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' }));
    c.on('open', () => { if (this.conn !== c) return; this.retryUntil = 0; clearTimeout(this.retryTimer); this.opened(); });
    c.on('data', d => { if (this.conn === c) this.rx(d); });
    c.on('close', () => { if (this.conn === c) this.dropped(); });
    c.on('error', () => { if (this.conn === c) this.dropped(); });
  }
  protected dropped() {
    if (this.closed) return;
    const was = this.isOpen; this.isOpen = false;
    try { this.conn?.close(); } catch { /* ignore */ }
    this.conn = null;
    if (was) this.onstate('lost');
    if (!this.retryUntil) this.retryUntil = performance.now() + 60000;
    this.scheduleRetry();
  }
  private scheduleRetry() {
    clearTimeout(this.retryTimer);
    if (this.closed) return;
    if (performance.now() > this.retryUntil) { this.retryUntil = 0; this.onstate('closed'); return; }
    this.retryTimer = window.setTimeout(() => this.connect(), 2500);
  }
  protected raw(msg: unknown) { try { this.conn?.send(msg); } catch { /* the heartbeat will notice */ } }
  protected shutdown() { clearTimeout(this.retryTimer); try { this.conn?.close(); } catch { /* ignore */ } try { this.peer?.destroy(); } catch { /* ignore */ } }
}

// ------------------------------------------------------------------ same-browser transport (only with ?local in the address, for testing)
class LocalRoom implements Room {
  onguest: (c: Chan) => void = () => {};
  onstate: (s: 'ready' | 'taken' | 'error', info?: string) => void = () => {};
  private ch: BroadcastChannel; private guests = new Map<string, LocalHostChan>();
  constructor(readonly code: string) {
    this.ch = new BroadcastChannel(PREFIX + code);
    this.ch.onmessage = e => {
      const { from, to, m } = e.data;
      if (to !== 'h') return;
      let g = this.guests.get(from);
      if (m.t === '__hello') {
        g?.drop();
        g = new LocalHostChan(this.ch, from); this.guests.set(from, g); this.onguest(g);
        this.ch.postMessage({ from: 'h', to: from, m: { t: '__hello' } }); g.open();
      } else if (m.t === '__bye') g?.drop();
      else g?.take(m);
    };
    setTimeout(() => this.onstate('ready'), 50);
  }
  close() { this.ch.close(); }
}
class LocalHostChan extends BaseChan {
  constructor(private ch: BroadcastChannel, private gid: string) { super(); }
  open() { this.opened(); } take(m: any) { if (this.isOpen) this.rx(m); } drop() { this.dropped(); }
  protected raw(msg: unknown) { this.ch.postMessage({ from: 'h', to: this.gid, m: msg }); }
  protected dropped() { if (this.isOpen) { this.isOpen = false; this.onstate('lost'); } }
  protected shutdown() { /* the room owns the channel */ }
}
class LocalJoin extends BaseChan {
  private ch: BroadcastChannel; private gid = Math.random().toString(36).slice(2);
  constructor(code: string) {
    super();
    this.ch = new BroadcastChannel(PREFIX + code);
    this.ch.onmessage = e => {
      const { to, m } = e.data;
      if (to !== this.gid) return;
      if (m.t === '__hello') { if (!this.isOpen) this.opened(); } else this.rx(m);
    };
    setTimeout(() => this.ch.postMessage({ from: this.gid, to: 'h', m: { t: '__hello' } }), 80);
  }
  protected raw(msg: unknown) { this.ch.postMessage({ from: this.gid, to: 'h', m: msg }); }
  protected dropped() { if (this.isOpen) { this.isOpen = false; this.onstate('lost'); } }
  protected shutdown() { this.ch.postMessage({ from: this.gid, to: 'h', m: { t: '__bye' } }); this.ch.close(); }
}

/** Smooths a networked object: it glides from where it is shown now to the newest reported position. */
export class Lerper {
  private ax = 0; private ay = 0; private az = 0; private aw = 0; private at = 0;
  private bx = 0; private by = 0; private bz = 0; private bw = 0; private bt = 0;
  private last = -1; private has = false;
  x = 0; y = 0; z = 0; yaw = 0;
  push(t: number, x: number, y: number, z: number, yaw: number) {
    if (!this.has || Math.hypot(x - this.x, z - this.z) > 4) { this.x = x; this.y = y; this.z = z; this.yaw = yaw; }   // first report or a teleport
    const gap = this.last < 0 ? 0.07 : Math.min(0.25, Math.max(0.03, t - this.last));
    this.last = t; this.has = true;
    this.ax = this.x; this.ay = this.y; this.az = this.z; this.aw = this.yaw; this.at = t;
    this.bx = x; this.by = y; this.bz = z; this.bw = yaw; this.bt = t + gap;
  }
  sample(t: number) {
    if (!this.has) return;
    const k = Math.min(1, Math.max(0, (t - this.at) / (this.bt - this.at)));
    this.x = this.ax + (this.bx - this.ax) * k; this.y = this.ay + (this.by - this.ay) * k; this.z = this.az + (this.bz - this.az) * k;
    let d = (this.bw - this.aw) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
    this.yaw = this.aw + d * k;
  }
}
