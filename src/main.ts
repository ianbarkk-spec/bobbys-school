// Start-up, menus, and the multiplayer lobby.
import { GameAudio } from './audio/audio';
import { Entity, Game, MatchCfg } from './game';
import { Controls } from './input/controls';
import { Chan, Room, cleanCode, deviceId, hostRoom, joinRoom, makeCode } from './net/net';
import { NOTES, ending } from './story';
import { getMap } from './sim/map';
import { getNav } from './sim/sim';
import { Mode } from './sim/state';
import { UI, loadSettings } from './ui/ui';
import { Physics } from './world/physics';

const ui = new UI(loadSettings());
const audio = new GameAudio();
const canvas = document.getElementById('c') as HTMLCanvasElement;
const controls = new Controls(canvas);
let game: Game;
let room: Room | null = null;                                   // when this device hosts
let slots: ({ cid: string; chan: Chan } | null)[] = [null, null]; // the host's guests
let lost = new Set<number>();                                    // guests whose connection has dropped mid-game
let join: Chan | null = null;                                    // when this device is a guest
let multiMode: Mode = 'coop';
let hostRole: 'runner' | 'bobby' = 'runner';
let lastCfg: MatchCfg | null = null;
let lastQuality = ui.settings.quality;

const tick = () => new Promise<void>(r => setTimeout(r, 30));
const newSeed = () => (Math.random() * 0x7fffffff) | 0;

// iOS: sound may only start from a touch, and the page must never scroll, zoom or select
const unlock = () => { audio.unlock(); audio.setVolume(ui.settings.volume); };
// Safari only counts some events as a real tap, so listen for all of them, every time
for (const ev of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'mousedown', 'click', 'keydown']) document.addEventListener(ev, unlock, { capture: true, passive: true });
document.getElementById('sound-test')!.addEventListener('click', () => {
  audio.test();
  setTimeout(() => { document.getElementById('sound-note')!.textContent = audio.running ? 'Sound is on. If you heard nothing, turn the device volume up and check Control Centre is not muted.' : 'This browser has not allowed sound yet. Tap Test sound again.'; }, 400);
});
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());
document.addEventListener('touchmove', e => {
  const t = e.target as HTMLElement;
  if (!t.closest('.scroll') && t.tagName !== 'INPUT') e.preventDefault();
}, { passive: false });

async function boot() {
  try {
    ui.setLoad(0.1, 'Drawing the floor plan…'); await tick();
    const map = getMap(); getNav(map);
    ui.setLoad(0.35, 'Bolting the doors…'); await tick();
    const physics = await Physics.create(map);
    ui.setLoad(0.6, 'Building the school…'); await tick();
    game = new Game(canvas, map, physics, ui, audio, controls);
    game.build();
    ui.setLoad(0.9, 'Waking Bobby…'); await tick();
    game.frame(performance.now());           // compile shaders behind the loading screen
    ui.setLoad(1, 'Ready'); await tick();
    (window as any).__game = game;
    game.onEnd = onEnd; game.onNote = showNote;
    requestAnimationFrame(loop);
    ui.show('menu');
  } catch (e) {
    console.error(e);
    ui.setLoad(1, 'Could not start: ' + (e instanceof Error ? e.message : String(e)));
  }
}
function loop(t: number) {
  requestAnimationFrame(loop);
  // never leave a player frozen behind a pause that has no screen showing
  if (game.running && game.paused && ui.current === '') game.setPaused(false);
  game.frame(t);
}

ui.onSettings = s => {
  audio.setVolume(s.volume); controls.sens = s.sens;
  if (game && s.quality !== lastQuality) { lastQuality = s.quality; game.setQuality(s.quality); }
};
controls.sens = ui.settings.sens;
ui.onItem = k => controls.pushItem(k);
ui.onPower = k => game?.usePower(k as 'warp' | 'haunt');

// ------------------------------------------------------------------ starting and ending matches
function startMatch(cfg: MatchCfg) { lastCfg = cfg; game.start(cfg); }

function onEnd(won: boolean) {
  const c = game.cfg; if (!c) return;
  const s = game.sim.state, bob = c.role === 'bobby';
  const mins = Math.floor(s.time / 60), secs = Math.floor(s.time % 60).toString().padStart(2, '0');
  ui.hud(false);
  ui.el('s-end').classList.toggle('lost', !won);
  ui.text('end-title', won ? (bob ? 'FOUND YOU' : 'YOU ESCAPED') : bob ? 'THEY ESCAPED' : 'BOBBY GOT YOU');
  ui.text('end-text', `${ending(won, game.endNotes, bob)}  ·  ${mins}:${secs}, ${s.fusesGot} of 3 fuses.`);
  ui.el('end-again').classList.toggle('hidden', !!c.net && !c.authoritative);
  ui.show('end');
}
ui.el('end-again').addEventListener('click', () => {
  if (!lastCfg) return;
  startMatch({ ...lastCfg, seed: newSeed(), state: undefined });
  slots.forEach((sl, i) => { if (sl) game.welcome(i); });
});

function closeNet() {
  for (const sl of slots) sl?.chan.close();
  slots = [null, null]; lost.clear();
  room?.close(); room = null;
  join?.close(); join = null;
}
function quitToMenu() {
  for (const sl of slots) sl?.chan.send({ t: 'bye' });
  join?.send({ t: 'bye' });
  setTimeout(closeNet, 150);
  if (game.running) game.stop();
  ui.show('menu');
}

function pause() {
  if (!game?.running) return;
  if (ui.current === 'pause') { game.setPaused(false); ui.show(null); return; }
  if (ui.current === 'note') { closeNote(); return; }
  if (ui.current !== '') return;
  game.setPaused(true);
  ui.el('pause-note').classList.toggle('hidden', !game.cfg?.net);
  ui.text('pause-notes', `Notes ${game.sim.state.notes.filter(Boolean).length}/${NOTES.length}`);
  ui.show('pause');
}
controls.onPause = pause;
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && game?.running && !game.paused && ui.current === '' && !controls.touch) pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && game?.running && !game.paused && ui.current === '') pause(); });

// ------------------------------------------------------------------ story notes
function showNote(n: number) {
  const note = NOTES[n];
  ui.text('note-title', note.title); ui.text('note-from', note.from); ui.text('note-body', note.body);
  game.setPaused(true);                         // solo: the world stops while you read. With friends it does not, so read fast.
  ui.show('note');
}
function closeNote() { ui.show(null); game.setPaused(false); }
ui.el('note-close').addEventListener('click', closeNote);
function listNotes() {
  const found = game.running ? game.sim.state.notes : [];
  ui.el('notes-list').innerHTML = NOTES.map((n, i) => found[i]
    ? `<h3>${n.title}</h3><p class="dim tiny">${n.from}</p><p>${n.body}</p>`
    : `<h3>Note ${i + 1}</h3><p class="missing">Not found yet.</p>`).join('');
}

// ------------------------------------------------------------------ multiplayer: hosting
/** Which character a guest plays. Guest 0 joined first. */
function slotEntity(slot: number): Entity {
  if (multiMode === 'coop') return { bobby: false, id: slot + 1 };
  if (hostRole === 'runner') return slot === 0 ? { bobby: true, id: 0 } : { bobby: false, id: 1 };
  return { bobby: false, id: slot };
}
const guestCount = () => slots.filter(Boolean).length;
function lobbyText() {
  const n = guestCount();
  (ui.el('host-start') as HTMLButtonElement).disabled = n === 0;
  ui.text('host-players', n === 0 ? 'Nobody has joined yet' : `${n + 1} players ready` + (n === 1 ? ' · a third can still join' : ''));
}
function netOverlay(title: string, text: string, canContinue: boolean) {
  ui.hud(false); ui.text('net-title', title); ui.text('net-text', text);
  ui.el('net-continue').classList.toggle('hidden', !canContinue);
  ui.show('net');
}
function resumeGame() { game.setFrozen(false); game.setPaused(false); ui.show(null); ui.hud(true, game.cfg!.role === 'bobby'); }

function host() {
  closeNet();
  const code = makeCode();
  ui.text('room-code', code); ui.text('host-status', 'Opening room…'); lobbyText();
  ui.show('host');
  const r = (room = hostRoom(code));
  r.onstate = (st, info) => {
    if (room !== r) return;
    if (st === 'ready') ui.text('host-status', 'Tell the other players this code.');
    else if (st === 'taken') host();                                   // someone else has this code: pick another
    else ui.text('host-status', 'Could not open a room (' + (info || 'network') + '). Check your connection and try again.');
  };
  r.onguest = chan => {
    let slot = -1;
    chan.onmsg = m => {
      if (room !== r) return;
      if (m.t === 'hello') {
        slot = slots.findIndex(sl => sl && sl.cid === m.cid);
        if (slot >= 0) { const old = slots[slot]!.chan; if (old !== chan) old.close(); }
        else if (!game.running) slot = slots.findIndex(sl => !sl);
        if (slot < 0) { chan.send({ t: 'full' }); setTimeout(() => chan.close(), 300); return; }
        slots[slot] = { cid: m.cid, chan };
        if (game.running) {                                            // a rejoin: send them the whole match and carry on
          lost.delete(slot); game.welcome(slot);
          if (lost.size === 0 && ui.current === 'net') resumeGame();
        } else lobbyText();
      } else if (slot < 0 || slots[slot]?.chan !== chan) return;
      else if (m.t === 'bye') gone(slot, true);
      else game.onNet(m, slot);
    };
    chan.onstate = st => { if (room === r && st === 'lost' && slot >= 0 && slots[slot]?.chan === chan) gone(slot, false); };
  };
  const gone = (slot: number, forGood: boolean) => {
    if (!game.running) { slots[slot] = null; lobbyText(); return; }
    lost.add(slot);
    const e = slotEntity(slot);
    game.setFrozen(true); game.setPaused(true);
    netOverlay(forGood ? 'A player left' : 'A player disconnected',
      e.bobby ? 'The player who was Bobby is gone, so this game cannot continue.' + (forGood ? '' : ` They can rejoin with the code ${code}.`)
        : `The game is paused.` + (forGood ? '' : ` They can rejoin with the code ${code}.`), !e.bobby);
  };
}
ui.el('host-start').addEventListener('click', () => {
  if (!room || guestCount() === 0) return;
  slots = slots.filter(Boolean).concat([null, null]).slice(0, 2);      // guests take the first places
  const n = guestCount();
  const players = multiMode === 'coop' ? n + 1 : hostRole === 'runner' ? n : n;
  const send = (msg: unknown, slot?: number) => { if (slot === undefined) slots.forEach(sl => sl?.chan.send(msg)); else slots[slot]?.chan.send(msg); };
  startMatch({ mode: multiMode, seed: newSeed(), role: multiMode === 'versus' ? hostRole : 'runner', id: 0, players, authoritative: true, net: { send }, slotEntity });
  slots.forEach((sl, i) => { if (sl) game.welcome(i); });
});
ui.el('net-continue').addEventListener('click', () => {
  for (const slot of lost) { const e = slotEntity(slot); if (!e.bobby) game.dropPlayer(e.id); slots[slot]?.chan.close(); slots[slot] = null; }
  lost.clear();
  if (game.sim.state.phase === 'play' || game.sim.state.phase === 'head') resumeGame(); else game.setFrozen(false);
});

// ------------------------------------------------------------------ multiplayer: joining
function joinGame(code: string) {
  closeNet();
  ui.text('join-status', 'Connecting…');
  const ch = (join = joinRoom(code));
  ch.onstate = st => {
    if (join !== ch) return;
    if (st === 'open') { ch.send({ t: 'hello', cid: deviceId() }); if (!game.running) ui.text('join-status', 'Connected. Waiting for the host to start…'); }
    else if (st === 'notfound') { ui.text('join-status', 'No room with that code. Check it and try again.'); closeNet(); }
    else if (st === 'error') { ui.text('join-status', 'Could not connect. Check your connection and try again.'); closeNet(); }
    else if (st === 'lost') {
      if (game.running) { game.setPaused(true); netOverlay('Connection lost', 'Trying to reconnect…', false); }
      else ui.text('join-status', 'Connection lost. Trying again…');
    } else if (st === 'closed') {
      if (game.running) { ui.text('net-title', 'Could not reconnect'); ui.text('net-text', 'The host may have left the game.'); }
      else ui.text('join-status', 'Could not reconnect. Try the code again.');
    }
  };
  ch.onmsg = m => {
    if (join !== ch) return;
    if (m.t === 'welcome') startMatch({ mode: m.mode, seed: m.seed, role: m.role, id: m.id, players: m.players, authoritative: false, net: { send: msg => ch.send(msg) }, state: m.state });
    else if (m.t === 'full') { ui.text('join-status', 'That game is full or has already started.'); closeNet(); }
    else if (m.t === 'bye') { if (game.running) game.setPaused(true); netOverlay('Host left', 'The host ended the game.', false); }
    else game.onNet(m);
  };
}
const joinInput = ui.el('join-code') as HTMLInputElement;
joinInput.addEventListener('input', () => { joinInput.value = cleanCode(joinInput.value); });
ui.el('join-go').addEventListener('click', () => {
  const code = cleanCode(joinInput.value);
  if (code.length < 5) { ui.text('join-status', 'The code has 5 digits.'); return; }
  joinInput.blur(); joinGame(code);
});
document.querySelectorAll<HTMLElement>('[data-role]').forEach(b => b.addEventListener('click', () => {
  hostRole = b.dataset.role as 'runner' | 'bobby';
  document.querySelectorAll<HTMLElement>('[data-role]').forEach(o => o.classList.toggle('sel', o === b));
}));

// ------------------------------------------------------------------ menu commands
ui.onCommand = cmd => {
  audio.click();
  switch (cmd) {
    case 'solo': startMatch({ mode: 'solo', seed: newSeed(), role: 'runner', id: 0, players: 1, authoritative: true, net: null }); break;
    case 'coop': case 'versus':
      multiMode = cmd;
      ui.text('multi-title', cmd === 'coop' ? 'Co-op' : 'Versus');
      ui.text('multi-desc', cmd === 'coop' ? 'Two or three players escape together from Bobby. One hosts, the others join with the room code.' : 'One player is Bobby, the others hide. The host chooses whether to be Bobby; otherwise the first to join is.');
      ui.el('role-pick').classList.toggle('hidden', cmd !== 'versus');
      ui.show('multi'); break;
    case 'host': host(); break;
    case 'join': ui.text('join-status', '\u00a0'); ui.show('join'); break;
    case 'leave': closeNet(); ui.show('menu'); break;
    case 'menu': ui.show('menu'); break;
    case 'notes': listNotes(); ui.show('notes'); break;
    case 'how': case 'settings': ui.show(cmd); break;
    case 'resume': pause(); break;
    case 'quit': quitToMenu(); break;
  }
};

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js').catch(() => {});
void boot();
