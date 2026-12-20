// Two-device play over WebRTC (PeerJS). One device hosts and gets a short room code,
// the other types it in. No accounts and no game server: the devices talk directly.
import type { DataConnection, Peer } from 'peerjs';

export type LinkState = 'ready' | 'open' | 'lost' | 'closed' | 'taken' | 'notfound' | 'error';

export interface Link {
  readonly code: string; readonly host: boolean;
  send(msg: unknown): void;
  close(): void;
  onmsg: (msg: any) => void;
  onstate: (s: LinkState, info?: string) => void;
}

const PREFIX = 'bobbys-school-v1-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';   // no I or O, so codes are easy to read out
export function makeCode(): string {
  let s = '';
  for (let i = 0; i < 5; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}
export const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);

const LOCAL = new URLSearchParams(location.search).has('local');   // same-browser transport, used for testing

export function openLink(host: boolean, code: string): Link {
  return LOCAL ? new LocalLink(host, code) : new PeerLink(host, code);
}

/** Shared behaviour: heartbeat so a silent drop is noticed within a few seconds. */
abstract class BaseLink implements Link {
  onmsg: (msg: any) => void = () => {};
  onstate: (s: LinkState, info?: string) => void = () => {};
  protected isOpen = false; protected closed = false;
  private lastRx = 0; private timer = 0;
  constructor(readonly host: boolean, readonly code: string) {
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

class PeerLink extends BaseLink {
  private peer: Peer | null = null; private conn: DataConnection | null = null;
  private retryUntil = 0; private retryTimer = 0;

  constructor(host: boolean, code: string) { super(host, code); void this.start(); }

  private async start() {
    try {
      const { Peer } = await import('peerjs');
      if (this.closed) return;
      const peer = (this.peer = this.host ? new Peer(PREFIX + this.code) : new Peer());
      peer.on('open', () => { if (this.host) this.onstate('ready'); else this.connect(); });
      peer.on('connection', c => { if (this.host) this.adopt(c); });
      peer.on('disconnected', () => { if (!this.closed && !peer.destroyed) { try { peer.reconnect(); } catch { /* retried by the timer */ } } });
      peer.on('error', (e: any) => {
        if (this.closed) return;
        if (e.type === 'unavailable-id') this.onstate('taken');
        else if (e.type === 'peer-unavailable') { if (this.retryUntil) this.scheduleRetry(); else this.onstate('notfound'); }
        else if (!this.isOpen) { if (this.retryUntil) this.scheduleRetry(); else this.onstate('error', e.type || String(e)); }
      });
    } catch (e) { this.onstate('error', String(e)); }
  }

  private connect() {
    if (this.closed || !this.peer || this.peer.destroyed) return;
    if (this.peer.disconnected) { try { this.peer.reconnect(); } catch { /* ignore */ } }
    this.adopt(this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' }));
  }

  private adopt(c: DataConnection) {
    if (this.conn && this.conn !== c) { try { this.conn.close(); } catch { /* ignore */ } }
    this.conn = c;
    c.on('open', () => { if (this.conn !== c) return; this.retryUntil = 0; clearTimeout(this.retryTimer); this.opened(); });
    c.on('data', d => { if (this.conn === c) this.rx(d); });
    c.on('close', () => { if (this.conn === c) this.dropped(); });
    c.on('error', () => { if (this.conn === c) this.dropped(); });
  }

  protected dropped() {
    if (this.closed) return;
    const was = this.isOpen;
    this.isOpen = false;
    try { this.conn?.close(); } catch { /* ignore */ }
    this.conn = null;
    if (was) this.onstate('lost');
    if (!this.host) {
      // the joining device keeps trying the same code for a minute
      if (!this.retryUntil) this.retryUntil = performance.now() + 60000;
      this.scheduleRetry();
    }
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

/** Two tabs of the same browser talking over a BroadcastChannel. Only used with ?local in the address, for testing. */
class LocalLink extends BaseLink {
  private ch: BroadcastChannel;
  constructor(host: boolean, code: string) {
    super(host, code);
    this.ch = new BroadcastChannel(PREFIX + code);
    this.ch.onmessage = e => {
      const { from, m } = e.data;
      if (from === (host ? 'h' : 'g')) return;
      if (m.t === '__hello') { if (host) this.ch.postMessage({ from: 'h', m: { t: '__hello' } }); if (!this.isOpen) this.opened(); return; }
      if (m.t === '__bye') { this.dropped(); return; }
      this.rx(m);
    };
    setTimeout(() => { if (host) this.onstate('ready'); else this.ch.postMessage({ from: 'g', m: { t: '__hello' } }); }, 50);
  }
  protected raw(msg: unknown) { this.ch.postMessage({ from: this.host ? 'h' : 'g', m: msg }); }
  protected dropped() { if (this.isOpen) { this.isOpen = false; this.onstate('lost'); } }
  protected shutdown() { this.ch.postMessage({ from: this.host ? 'h' : 'g', m: { t: '__bye' } }); this.ch.close(); }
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
