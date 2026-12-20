// Start-up, menus, and the multiplayer lobby.
import { GameAudio } from './audio/audio';
import { Game, MatchCfg } from './game';
import { Controls } from './input/controls';
import { Link, cleanCode, makeCode, openLink } from './net/net';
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
let link: Link | null = null;
let multiMode: Mode = 'coop';
let hostRole: 'runner' | 'bobby' = 'runner';
let lastCfg: MatchCfg | null = null;
let lastQuality = ui.settings.quality;

const tick = () => new Promise<void>(r => setTimeout(r, 30));
const newSeed = () => (Math.random() * 0x7fffffff) | 0;

// iOS: sound may only start from a touch, and the page must never scroll, zoom or select
const unlock = () => { audio.unlock(); audio.setVolume(ui.settings.volume); };
addEventListener('pointerdown', unlock, { passive: true }); addEventListener('keydown', unlock);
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
    game.onEnd = onEnd;
    requestAnimationFrame(loop);
    ui.show('menu');
  } catch (e) {
    console.error(e);
    ui.setLoad(1, 'Could not start: ' + (e instanceof Error ? e.message : String(e)));
  }
}
function loop(t: number) { requestAnimationFrame(loop); game.frame(t); }

ui.onSettings = s => {
  audio.setVolume(s.volume); controls.sens = s.sens;
  if (game && s.quality !== lastQuality) { lastQuality = s.quality; game.setQuality(s.quality); }
};
controls.sens = ui.settings.sens;

// ------------------------------------------------------------------ starting and ending matches
function startMatch(cfg: MatchCfg) { lastCfg = cfg; game.start(cfg); }

function onEnd(won: boolean) {
  const c = game.cfg; if (!c) return;
  const s = game.sim.state, bob = c.role === 'bobby';
  const mins = Math.floor(s.time / 60), secs = Math.floor(s.time % 60).toString().padStart(2, '0');
  ui.hud(false);
  ui.el('s-end').classList.toggle('lost', !won);
  ui.text('end-title', won ? (bob ? 'YOU CAUGHT THEM' : 'YOU ESCAPED') : bob ? 'THEY ESCAPED' : 'BOBBY GOT YOU');
  ui.text('end-text', won ? (bob ? `It took ${mins}:${secs}.` : `Out in ${mins}:${secs} with ${s.fusesGot} fuses.`) : bob ? 'They found all three fuses and got out.' : `You found ${s.fusesGot} of 3 fuses.`);
  const again = ui.el('end-again') as HTMLButtonElement;
  again.classList.toggle('hidden', !!c.link && !c.authoritative);
  ui.show('end');
}
ui.el('end-again').addEventListener('click', () => {
  if (!lastCfg) return;
  const cfg = { ...lastCfg, seed: newSeed(), state: undefined };
  startMatch(cfg);
  if (cfg.link) game.welcome();
});

function quitToMenu() {
  if (link) { link.send({ t: 'bye' }); const l = link; link = null; setTimeout(() => l.close(), 150); }
  if (game.running) game.stop();
  ui.show('menu');
}

function pause() {
  if (!game?.running) return;
  if (ui.current === 'pause') { game.setPaused(false); ui.show(null); return; }
  if (ui.current !== '') return;
  game.setPaused(true);
  ui.el('pause-note').classList.toggle('hidden', !game.cfg?.link);
  ui.show('pause');
}
controls.onPause = pause;
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && game?.running && !game.paused && ui.current === '' && !controls.touch) pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && game?.running && !game.paused && ui.current === '') pause(); });

// ------------------------------------------------------------------ multiplayer lobby
function closeLink() { link?.close(); link = null; }

function host() {
  closeLink();
  const code = makeCode();
  ui.text('room-code', code); ui.text('host-status', 'Opening room…');
  (ui.el('host-start') as HTMLButtonElement).disabled = true;
  ui.show('host');
  const l = (link = openLink(true, code));
  l.onstate = (st, info) => {
    if (link !== l) return;
    if (st === 'ready') ui.text('host-status', 'Tell the other player this code. Waiting for them to join…');
    else if (st === 'taken') host();                                  // someone else has this code: pick another
    else if (st === 'error') ui.text('host-status', 'Could not open a room (' + (info || 'network') + '). Check your connection and try again.');
    else if (st === 'open') {
      if (!game.running) { ui.text('host-status', 'The other player is here.'); (ui.el('host-start') as HTMLButtonElement).disabled = false; }
    } else if (st === 'lost') {
      if (game.running) {
        game.setFrozen(true); game.setPaused(true); ui.hud(false);
        ui.text('net-title', 'Player disconnected'); ui.text('net-text', `The game is paused. They can rejoin with the code ${code}.`);
        ui.show('net');
      } else { ui.text('host-status', 'The other player left. Waiting for them to join…'); (ui.el('host-start') as HTMLButtonElement).disabled = true; }
    }
  };
  l.onmsg = m => {
    if (link !== l) return;
    if (m.t === 'hello') {
      if (game.running) {                                             // a rejoin: send them the whole match and carry on
        game.welcome(); game.setFrozen(false); game.setPaused(false);
        ui.show(null); ui.hud(true, game.cfg!.role === 'bobby');
      }
    } else if (m.t === 'bye') {
      if (game.running) { ui.hud(false); game.setPaused(true); ui.text('net-title', 'Player left'); ui.text('net-text', 'The other player left the game.'); ui.show('net'); }
    } else game.onNet(m);
  };
}
ui.el('host-start').addEventListener('click', () => {
  if (!link) return;
  startMatch({ mode: multiMode, seed: newSeed(), role: multiMode === 'versus' ? hostRole : 'runner', id: 0, authoritative: true, link });
  game.welcome();
});

function join(code: string) {
  closeLink();
  ui.text('join-status', 'Connecting…');
  const l = (link = openLink(false, code));
  l.onstate = st => {
    if (link !== l) return;
    if (st === 'open') { l.send({ t: 'hello' }); if (!game.running) ui.text('join-status', 'Connected. Waiting for the host to start…'); }
    else if (st === 'notfound') { ui.text('join-status', 'No room with that code. Check it and try again.'); closeLink(); }
    else if (st === 'error') { ui.text('join-status', 'Could not connect. Check your connection and try again.'); closeLink(); }
    else if (st === 'lost') {
      if (game.running) { game.setPaused(true); ui.hud(false); ui.text('net-title', 'Connection lost'); ui.text('net-text', 'Trying to reconnect…'); ui.show('net'); }
      else ui.text('join-status', 'Connection lost. Trying again…');
    } else if (st === 'closed') {
      if (game.running) { ui.text('net-title', 'Could not reconnect'); ui.text('net-text', 'The host may have left the game.'); }
      else ui.text('join-status', 'Could not reconnect. Try the code again.');
    }
  };
  l.onmsg = m => {
    if (link !== l) return;
    if (m.t === 'welcome') startMatch({ mode: m.mode, seed: m.seed, role: m.role, id: m.id, authoritative: false, link: l, state: m.state });
    else if (m.t === 'bye') { ui.hud(false); if (game.running) game.setPaused(true); ui.text('net-title', 'Host left'); ui.text('net-text', 'The host ended the game.'); ui.show('net'); }
    else game.onNet(m);
  };
}
const joinInput = ui.el('join-code') as HTMLInputElement;
joinInput.addEventListener('input', () => { joinInput.value = cleanCode(joinInput.value); });
ui.el('join-go').addEventListener('click', () => {
  const code = cleanCode(joinInput.value);
  if (code.length < 5) { ui.text('join-status', 'The code has 5 letters.'); return; }
  joinInput.blur(); join(code);
});
document.querySelectorAll<HTMLElement>('[data-role]').forEach(b => b.addEventListener('click', () => {
  hostRole = b.dataset.role as 'runner' | 'bobby';
  document.querySelectorAll<HTMLElement>('[data-role]').forEach(o => o.classList.toggle('sel', o === b));
}));

// ------------------------------------------------------------------ menu commands
ui.onCommand = cmd => {
  audio.click();
  switch (cmd) {
    case 'solo': startMatch({ mode: 'solo', seed: newSeed(), role: 'runner', id: 0, authoritative: true, link: null }); break;
    case 'coop': case 'versus':
      multiMode = cmd;
      ui.text('multi-title', cmd === 'coop' ? 'Co-op' : 'Versus');
      ui.text('multi-desc', cmd === 'coop' ? 'Two players escape together from Bobby. One hosts, the other joins with the room code.' : 'One player hides, the other is Bobby. The host chooses who is who.');
      ui.el('role-pick').classList.toggle('hidden', cmd !== 'versus');
      ui.show('multi'); break;
    case 'host': host(); break;
    case 'join': ui.text('join-status', '\u00a0'); ui.show('join'); break;
    case 'leave': closeLink(); ui.show('menu'); break;
    case 'menu': ui.show('menu'); break;
    case 'how': case 'settings': ui.show(cmd); break;
    case 'resume': pause(); break;
    case 'quit': quitToMenu(); break;
  }
};

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js').catch(() => {});
void boot();
