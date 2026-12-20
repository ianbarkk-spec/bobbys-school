// Bobby and the player characters: low-poly, built from simple shapes, animated in code.
import * as THREE from 'three';
import { BobbyState, C, PlayerState } from '../sim/state';

const lam = (color: number, o: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...o });

function part(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; return m;
}
function joint(parent: THREE.Object3D, x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g;
}

/** Bobby: 2.6 m of orange menace. Front of the model is +z. */
export class BobbyModel {
  readonly root = new THREE.Group();
  private hips: THREE.Group; private chest: THREE.Group; private head: THREE.Group; private jaw: THREE.Group;
  private armL: THREE.Group; private armR: THREE.Group; private foreL: THREE.Group; private foreR: THREE.Group;
  private legL: THREE.Group; private legR: THREE.Group; private shinL: THREE.Group; private shinR: THREE.Group;
  private ball: THREE.Mesh; private eyeMat: THREE.MeshBasicMaterial; private mawMat!: THREE.MeshBasicMaterial; readonly light: THREE.PointLight;
  private twitch = 0; private twitchT = 2; private twitchDir = 1;
  /** Set by the game during a jump scare: mouth wide, arms out. */
  scare = 0;
  private phase = 0; private duck = 0; private lastX = 0; private lastZ = 0; private speed = 0;
  stepped = false;      // set for one frame whenever a foot lands (drives the footstep sound)
  private lastStep = 0;

  constructor(fur: THREE.Texture) {
    const orange = lam(0xf0780f, { map: fur }), dark = lam(0xa8480a, { map: fur }), belly = lam(0xffa24a, { map: fur });
    const claw = lam(0x1a1410), tooth = lam(0xe8e2c8), mouth = lam(0x140606);
    this.eyeMat = new THREE.MeshBasicMaterial({ color: 0xffe9a0, fog: false });

    this.hips = joint(this.root, 0, 1.22, 0);
    this.hips.add(part(new THREE.BoxGeometry(0.85, 0.4, 0.6), dark, 0, 0, 0));
    this.chest = joint(this.hips, 0, 0.15, 0);
    // hunched barrel body, wide shoulders
    const torso = part(new THREE.CylinderGeometry(0.62, 0.5, 0.95, 8), orange, 0, 0.5, 0); torso.scale.z = 0.78; this.chest.add(torso);
    const gut = part(new THREE.SphereGeometry(0.46, 8, 6), belly, 0, 0.3, 0.22); gut.scale.set(1, 1.05, 0.7); this.chest.add(gut);
    this.chest.add(part(new THREE.BoxGeometry(1.5, 0.34, 0.6), orange, 0, 0.92, -0.02));
    for (let i = 0; i < 4; i++) this.chest.add(part(new THREE.ConeGeometry(0.1, 0.32, 4), dark, 0, 0.35 + i * 0.22, -0.42 - (i === 3 ? -0.05 : 0)).rotateX(-1.2)); // spines down the back

    this.head = joint(this.chest, 0, 1.08, 0.12);
    this.head.add(part(new THREE.BoxGeometry(0.84, 0.58, 0.66), orange, 0, 0.24, 0));
    this.head.add(part(new THREE.BoxGeometry(0.9, 0.11, 0.2), dark, 0, 0.5, 0.3).rotateX(0.25));  // heavy brow
    const socket = lam(0x100402);
    for (const s of [-1, 1]) {
      this.head.add(part(new THREE.BoxGeometry(0.24, 0.17, 0.04), socket, s * 0.22, 0.36, 0.325));
      this.head.add(part(new THREE.SphereGeometry(0.075, 8, 6), this.eyeMat, s * 0.22, 0.355, 0.335));
      this.head.add(part(new THREE.ConeGeometry(0.11, 0.36, 4), dark, s * 0.36, 0.66, -0.05).rotateZ(-s * 0.5)); // ears
    }
    this.head.add(part(new THREE.BoxGeometry(0.7, 0.13, 0.06), mouth, 0, 0.07, 0.33));           // wide grin
    this.mawMat = new THREE.MeshBasicMaterial({ color: 0x300800, fog: false });
    this.head.add(part(new THREE.BoxGeometry(0.6, 0.2, 0.3), this.mawMat, 0, -0.02, 0.14));      // the glow at the back of his throat
    for (let i = 0; i < 8; i++) this.head.add(part(new THREE.ConeGeometry(0.04, 0.13, 4), tooth, -0.28 + i * 0.08, 0.085, 0.34).rotateX(Math.PI));
    this.jaw = joint(this.head, 0, 0.0, 0.05);
    this.jaw.add(part(new THREE.BoxGeometry(0.78, 0.16, 0.6), dark, 0, -0.07, 0.02));
    for (let i = 0; i < 7; i++) this.jaw.add(part(new THREE.ConeGeometry(0.04, 0.12, 4), tooth, -0.24 + i * 0.08, 0.05, 0.3));

    const arm = (s: number) => {
      const sh = joint(this.chest, s * 0.82, 0.9, 0);
      sh.add(part(new THREE.CylinderGeometry(0.17, 0.14, 0.72, 6), orange, 0, -0.36, 0));
      const fore = joint(sh, 0, -0.72, 0);
      fore.add(part(new THREE.CylinderGeometry(0.14, 0.17, 0.7, 6), dark, 0, -0.35, 0));
      fore.add(part(new THREE.BoxGeometry(0.3, 0.26, 0.3), orange, 0, -0.8, 0));
      for (let i = 0; i < 4; i++) fore.add(part(new THREE.ConeGeometry(0.04, 0.34, 4), claw, -0.13 + i * 0.085, -1.06, 0.08 + (i % 2) * 0.03).rotateX(Math.PI - 0.25));
      return { sh, fore };
    };
    const L = arm(1), R = arm(-1);
    this.armL = L.sh; this.foreL = L.fore; this.armR = R.sh; this.foreR = R.fore;
    // bat in the right hand, dodgeball in the left
    const bat = part(new THREE.CylinderGeometry(0.075, 0.035, 1.25, 7), lam(0x6b4a2a), 0, -0.85, 0.6); bat.rotation.x = Math.PI / 2; this.foreR.add(bat);
    this.ball = part(new THREE.SphereGeometry(0.2, 10, 8), lam(0xc0281c, { flatShading: false }), 0, -0.98, 0.12); this.foreL.add(this.ball);

    const leg = (s: number) => {
      const hip = joint(this.hips, s * 0.27, -0.12, 0);
      hip.add(part(new THREE.CylinderGeometry(0.2, 0.16, 0.56, 6), orange, 0, -0.28, 0));
      const shin = joint(hip, 0, -0.56, 0);
      shin.add(part(new THREE.CylinderGeometry(0.15, 0.13, 0.5, 6), dark, 0, -0.25, 0));
      shin.add(part(new THREE.BoxGeometry(0.3, 0.12, 0.5), orange, 0, -0.5, 0.1));
      return { hip, shin };
    };
    const LL = leg(1), RL = leg(-1);
    this.legL = LL.hip; this.shinL = LL.shin; this.legR = RL.hip; this.shinR = RL.shin;

    this.light = new THREE.PointLight(0xff7a20, 0, 7, 1.6);
    this.light.position.set(0, 2.2, 0.5); this.root.add(this.light);
  }

  update(dt: number, b: BobbyState, x: number, y: number, z: number, yaw: number, time: number, firstPerson: boolean) {
    this.root.visible = !firstPerson;
    this.root.position.set(x, y, z); this.root.rotation.y = yaw + Math.PI;
    const sp = Math.hypot(x - this.lastX, z - this.lastZ) / Math.max(dt, 1e-3);
    this.lastX = x; this.lastZ = z;
    this.speed += (Math.min(sp, 6) - this.speed) * Math.min(1, dt * 8);
    const v = this.speed, run = v > 3.4;
    this.phase += dt * (2.2 + v * 1.55) * (v > 0.2 ? 1 : 0);
    const s = Math.sin(this.phase), c = Math.cos(this.phase), amp = Math.min(1, v / 2.2) * (run ? 0.85 : 0.55);
    const stepIdx = Math.floor(this.phase / Math.PI);
    this.stepped = v > 0.3 && stepIdx !== this.lastStep; this.lastStep = stepIdx;

    this.duck += ((b.duck ? 1 : 0) - this.duck) * Math.min(1, dt * 7);
    const dk = this.duck, frozen = b.st === 'frozen', stun = b.st === 'stunned';
    const breathe = Math.sin(time * 1.7) * 0.02;

    // legs
    this.legL.rotation.x = s * amp + dk * -0.75; this.legR.rotation.x = -s * amp + dk * -0.75;
    this.shinL.rotation.x = Math.max(0, -c) * amp * 1.1 + dk * 1.4; this.shinR.rotation.x = Math.max(0, c) * amp * 1.1 + dk * 1.4;
    this.hips.position.y = 1.22 - dk * 0.42 + Math.abs(c) * 0.05 * amp - (stun ? 0.12 : 0);
    // body: hunched, leaning into a run, bent double under a doorway
    this.chest.rotation.x = 0.16 + (run ? 0.22 : 0) + dk * 0.55 + breathe + (stun ? 0.5 : 0) + (frozen ? 0.3 : 0);
    this.chest.rotation.z = s * 0.05 * amp;
    this.chest.rotation.y = -s * 0.12 * amp;
    // head
    let hy = 0, hx = -0.1 - dk * 0.35;
    if (b.st === 'listen' || b.st === 'investigate' || b.st === 'search') hy = Math.sin(time * 1.3) * 0.5;
    if (b.st === 'alert') { hx -= 0.15; this.head.rotation.z = 0.25; } else this.head.rotation.z = 0;
    if (stun) { hy = Math.sin(time * 14) * 0.25; hx = 0.4; }
    if (frozen) hx = 0.45;
    // every so often his head snaps to one side, like something adjusting inside the suit
    if ((this.twitchT -= dt) <= 0 && !frozen) { this.twitchT = 1.5 + Math.random() * 5; this.twitch = 1; this.twitchDir = Math.random() < 0.5 ? -1 : 1; }
    this.twitch = Math.max(0, this.twitch - dt * 5);
    const tw = this.twitch > 0 ? Math.sin(this.twitch * Math.PI) * 0.55 * this.twitchDir : 0;
    if (b.st === 'search' && !b.moving && v < 0.2) { hx += 0.25; this.chest.rotation.x += 0.35; }      // leaning in to peer at a hiding spot
    if (this.scare > 0) { hx = -0.25; hy = 0; }
    this.head.rotation.set(hx, hy, this.head.rotation.z + tw);
    const gape = this.scare > 0 ? 0.95 : b.st === 'chase' ? 0.4 + Math.sin(time * 9) * 0.12 : b.act ? 0.5 : 0.05 + Math.abs(breathe) * 2;
    this.jaw.rotation.x = gape;
    this.mawMat.color.setRGB(0.15 + gape * 1.1, 0.03 + gape * 0.3, 0);

    // arms: swing with the walk unless he is doing something with them
    let rx = -s * amp * 0.8 + 0.1, lx = s * amp * 0.8 + 0.1, rf = -0.25 - amp * 0.3, lf = -0.25 - amp * 0.3, rz = -0.12, lz = 0.12;
    if (b.act === 'swing') {
      const t = b.actT / C.MELEE_WINDUP;
      if (t < 1) { rx = -2.7 * t; rf = -0.9 * t; }                      // wind up over the head
      else { const k = Math.min(1, (t - 1) * 3.5); rx = -2.7 + 3.6 * k; rf = -0.9 + 0.8 * k; this.chest.rotation.x += 0.5 * k; }
    } else if (b.act === 'throw') {
      const t = b.actT / C.THROW_WINDUP;
      if (t < 1) { lx = 1.2 * t; lf = -1.2 * t; this.chest.rotation.y += 0.5 * t; }
      else { const k = Math.min(1, (t - 1) * 4); lx = 1.2 - 3.2 * k; lf = -1.2 + 1.1 * k; this.chest.rotation.y += 0.5 - 0.9 * k; }
    } else if (b.act === 'open') {
      const t = Math.min(1, b.actT / C.OPEN_TIME);
      rx = lx = -1.5 * Math.min(1, t * 2); rf = lf = -0.3 - Math.sin(t * 20) * 0.2;
    } else if (b.act === 'smash') {
      const t = b.actT / C.SMASH_WINDUP;
      if (t < 1) { rx = lx = -2.9 * Math.min(1, t * 1.6) + Math.sin(time * 30) * 0.04; rf = lf = -0.6; this.chest.rotation.x -= 0.25 * Math.min(1, t * 1.6); }   // both hands high, shaking with rage
      else { const k = Math.min(1, (t - 1) * 9); rx = lx = -2.9 + 3.9 * k; rf = lf = -0.6 + 0.5 * k; this.chest.rotation.x += 0.7 * k; }
    } else if (this.scare > 0) { rx = lx = -1.7; rf = lf = -0.5; rz = -0.6; lz = 0.6; }
    else if (b.st === 'chase') { rx -= 0.7; rf -= 0.5; }             // bat raised while he runs at you
    else if (frozen) { rx = lx = 0.2; rf = lf = -0.1; }
    this.armR.rotation.set(rx, 0, rz); this.armL.rotation.set(lx, 0, lz);
    this.foreR.rotation.x = rf; this.foreL.rotation.x = lf;
    this.ball.visible = b.throwCd <= 0 || (b.act === 'throw' && b.actT < C.THROW_WINDUP);

    // eyes: dim while frozen, yellow on patrol, burning red when he has seen you
    const hot = b.st === 'chase' ? 1 : b.alert;
    if (frozen) this.eyeMat.color.setRGB(0.12, 0.1, 0.08);
    else this.eyeMat.color.setRGB(1, 0.9 - hot * 0.75, 0.6 - hot * 0.58);
    this.light.intensity = firstPerson ? 0 : frozen ? 0.4 : 2.2 + hot * 2.5 + Math.sin(time * 20) * 0.15 + (this.scare > 0 ? 6 : 0);
    this.light.color.setRGB(1, 0.48 - hot * 0.3, 0.12);
  }
}

/** The other player's character (and a flashlight you can see). Front is +z. */
export class PlayerModel {
  readonly root = new THREE.Group();
  private body: THREE.Group; private head: THREE.Mesh; private legL: THREE.Group; private legR: THREE.Group; private armL: THREE.Group; private armR: THREE.Group;
  readonly torch: THREE.SpotLight; private lens: THREE.MeshBasicMaterial;
  private phase = 0; private lx = 0; private lz = 0; private crouch = 0;

  constructor(color: number) {
    const shirt = lam(color), skin = lam(0xd9a57a), trousers = lam(0x2c3340), pack = lam(0x7a2a22);
    this.body = joint(this.root, 0, 0.85, 0);
    this.body.add(part(new THREE.BoxGeometry(0.46, 0.6, 0.26), shirt, 0, 0.32, 0));
    this.body.add(part(new THREE.BoxGeometry(0.34, 0.42, 0.16), pack, 0, 0.34, -0.2));
    this.head = part(new THREE.BoxGeometry(0.26, 0.28, 0.26), skin, 0, 0.78, 0); this.body.add(this.head);
    this.body.add(part(new THREE.BoxGeometry(0.28, 0.1, 0.28), lam(0x3a2a1a), 0, 0.93, 0));
    const limb = (parent: THREE.Object3D, x: number, y: number, len: number, w: number, mat: THREE.Material) => {
      const j = joint(parent, x, y, 0); j.add(part(new THREE.BoxGeometry(w, len, w), mat, 0, -len / 2, 0)); return j;
    };
    this.legL = limb(this.root, 0.12, 0.85, 0.85, 0.17, trousers); this.legR = limb(this.root, -0.12, 0.85, 0.85, 0.17, trousers);
    this.armL = limb(this.body, 0.3, 0.6, 0.58, 0.12, shirt); this.armR = limb(this.body, -0.3, 0.6, 0.58, 0.12, shirt);
    this.armR.rotation.x = -1.2;
    this.lens = new THREE.MeshBasicMaterial({ color: 0xfff2c0, fog: false });
    const tube = part(new THREE.CylinderGeometry(0.035, 0.045, 0.2, 6), lam(0x222222), 0, -0.6, 0.08); tube.rotation.x = Math.PI / 2 - 1.2 + 1.2; this.armR.add(tube);
    this.armR.add(part(new THREE.SphereGeometry(0.04, 6, 4), this.lens, 0, -0.62, 0.02));
    this.torch = new THREE.SpotLight(0xfff0d0, 0, 18, 0.42, 0.6, 1.3);
    this.torch.position.set(-0.3, 1.35, 0.35); this.root.add(this.torch);
    this.torch.target.position.set(-0.3, 1.25, 4); this.root.add(this.torch.target);
  }

  update(dt: number, p: PlayerState, x: number, y: number, z: number, yaw: number, pitch: number, show: boolean) {
    this.root.visible = show && p.st === 'active';
    if (!this.root.visible) { this.torch.intensity = 0; return; }
    this.root.position.set(x, y, z); this.root.rotation.y = yaw + Math.PI;
    const v = Math.min(6, Math.hypot(x - this.lx, z - this.lz) / Math.max(dt, 1e-3)); this.lx = x; this.lz = z;
    this.phase += dt * (3 + v * 2) * (v > 0.2 ? 1 : 0);
    const s = Math.sin(this.phase) * Math.min(1, v / 2) * 0.7;
    this.crouch += ((p.crouch ? 1 : 0) - this.crouch) * Math.min(1, dt * 10);
    this.legL.rotation.x = s - this.crouch * 0.9; this.legR.rotation.x = -s - this.crouch * 0.9;
    this.legL.scale.y = this.legR.scale.y = 1 - this.crouch * 0.35;
    this.legL.position.y = this.legR.position.y = this.body.position.y = 0.85 - this.crouch * 0.4;
    this.body.rotation.x = this.crouch * 0.35;
    this.armL.rotation.x = -s;
    this.torch.intensity = p.light ? 26 : 0;
    this.lens.color.setHex(p.light ? 0xfff2c0 : 0x333333);
    this.torch.target.position.set(-0.3, 1.25 + Math.sin(pitch) * 4, 4);
    this.torch.position.y = 1.35 - this.crouch * 0.5;
  }
}
