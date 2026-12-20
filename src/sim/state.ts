// Plain-data game state. It is sent over the network as-is, so keep it JSON-friendly.

export type Mode = 'solo' | 'coop' | 'versus';
export type Phase = 'head' | 'play' | 'won' | 'lost';

/** Tunable rules. The automated tests read these, so the rules and the tests cannot drift apart. */
export const C = {
  LIVES: 3, HEAD_START: 15, PROTECT: 4, STUN: 2,
  SAFE_STAY: 20, SAFE_LOCKOUT: 30, SAFE_EJECT_PROTECT: 3, SAFE_REFILL: 0.5,
  BREATH: 30, SPOT_LOCK: 10,
  MELEE_RANGE: 1.8, MELEE_WINDUP: 0.5, MELEE_RECOVER: 1.5, MELEE_ARC: 1.05,
  THROW_RANGE: 12, THROW_CD: 6, THROW_WINDUP: 0.45, BALL_SPEED: 15,
  WALK: 3.0, SPRINT: 5.2, CROUCH: 1.5, STAMINA: 5,
  NOISE_WALK: 5, NOISE_SPRINT: 14, NOISE_DOOR: 8, NOISE_FUSE: 6, NOISE_GASP: 8,
  B_PATROL: 2.2, B_SEARCH: 3.0, B_CHASE: 4.6, B_HUMAN_WALK: 3.2, B_HUMAN_RUN: 4.6,
  SEE_LIT: 18, SEE_DARK: 8, FOV: 0.96, HUMAN_FOV: 0.85, HUMAN_SEE_LIT: 22, HUMAN_SEE_DARK: 10,
  REACH: 2.0, FUSES: 3, OPEN_TIME: 1.1, SEARCH_TIME: 20,
  PLAYER_H: 1.7, BOBBY_H: 2.6,
};

export interface PlayerState {
  id: number; x: number; y: number; z: number; yaw: number; pitch: number;
  crouch: boolean; sprint: boolean; moving: boolean; light: boolean;
  lives: number; st: 'active' | 'hiding' | 'down' | 'escaped';
  spot: number;       // hiding spot id, or -1
  protect: number;    // seconds of protection left
  safeT: number;      // seconds of safe-room time left
  lockout: number;    // seconds until safe rooms can be used again
  inSafe: number;     // safe room id, or -1
  breath: number;     // seconds of hiding left
  tp: number;         // teleport counter; a device ignores its own old positions after a teleport
  revived: boolean;   // co-op: this player has already been revived once
  seenHiding: boolean;
  vx: number; vz: number;
}

export interface BobbyState {
  x: number; y: number; z: number; yaw: number; pitch: number;
  st: string;         // what he is doing (frozen, patrol, listen, investigate, chase, search, stunned)
  act: '' | 'swing' | 'throw' | 'open'; actT: number; actArg: number;
  stun: number; meleeCd: number; throwCd: number;
  duck: boolean; moving: boolean; run: boolean; human: boolean; alert: number; tp: number;
}

export interface Ball { id: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; d: number }
export interface SpotState { occ: number; seen: boolean; lock: number }

export interface GameState {
  mode: Mode; seed: number; phase: Phase; time: number; headT: number;
  players: PlayerState[]; bobby: BobbyState; balls: Ball[];
  doors: boolean[];           // per gap id: open?
  spots: SpotState[];
  fuses: { place: number; taken: boolean }[];
  fusesGot: number;
  paused: boolean;
}

export type Ev =
  | { e: 'release' }
  | { e: 'hit'; p: number; by: 'bat' | 'ball' | 'pull'; lives: number }
  | { e: 'respawn'; p: number; room: number }
  | { e: 'spotted'; p: number }
  | { e: 'giveup' }
  | { e: 'sniff'; spot: number }
  | { e: 'taunt' }
  | { e: 'door'; id: number; open: boolean; by: number }
  | { e: 'locked'; p: number; need: number }
  | { e: 'deny'; spot: number }
  | { e: 'hide'; p: number; spot: number; seen: boolean }
  | { e: 'unhide'; p: number; spot: number; gasp: boolean }
  | { e: 'fuse'; p: number; n: number; x: number; z: number }
  | { e: 'swing' } | { e: 'throw' } | { e: 'open'; spot: number }
  | { e: 'ballEnd'; x: number; y: number; z: number }
  | { e: 'eject'; p: number }
  | { e: 'revive'; p: number; by: number }
  | { e: 'noise'; x: number; z: number; r: number }
  | { e: 'end'; won: boolean };
