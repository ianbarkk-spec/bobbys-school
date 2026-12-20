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

/**
 * Bobby. A mascot costume nobody is wearing: too tall, too thin, arms that reach the floor, a head that is mostly teeth,
 * black sockets with pinprick eyes that follow you, and a seam down the belly that opens. On patrol he moves in jerks,
 * like stop-motion. When he has seen you he drops onto all fours and gallops. Front of the model is +z.
 */
export class BobbyModel {
  readonly root = new THREE.Group();
  private hips: THREE.Group; private chest: THREE.Group; private neck: THREE.Group; private head: THREE.Group; private jaw: THREE.Group;
  private armL: THREE.Group; private armR: THREE.Group; private foreL: THREE.Group; private foreR: THREE.Group;
  private legL: THREE.Group; private legR: THREE.Group; private shinL: THREE.Group; private shinR: THREE.Group;
  private lipL: THREE.Mesh; private lipR: THREE.Mesh; private pupils: THREE.Mesh[] = [];
  private ball: THREE.Mesh; private bat: THREE.Mesh; private eyeMat: THREE.MeshBasicMaterial; private mawMat: THREE.MeshBasicMaterial; readonly light: THREE.PointLight;
  private phase = 0; private duck = 0; private crawl = 0; private lastX = 0; private lastZ = 0; private speed = 0;
  private twitch = 0; private twitchT = 2; private twitchDir = 1; private headYaw = 0; private headPitch = 0; private tilt = 0;
  private lastStep = 0; private local = new THREE.Vector3();
  stepped = false;      // set for one frame whenever a foot (or hand) lands
  /** Set by the game during a jump scare: everything open. */
  scare = 0;
  /** A phantom is only a shape and two eyes. */
  ghost = false;

  constructor(fur: THREE.Texture) {
    const orange = lam(0xd9610a, { map: fur }), dark = lam(0x7a3206, { map: fur }), pale = lam(0xe89a55, { map: fur });
    const black = lam(0x050303), claw = lam(0x0d0a08), tooth = lam(0xd9d2b4);
    this.eyeMat = new THREE.MeshBasicMaterial({ color: 0xfff4c8, fog: false });
    this.mawMat = new THREE.MeshBasicMaterial({ color: 0x1a0300, fog: false });

    this.hips = joint(this.root, 0, 1.25, 0);
    this.hips.add(part(new THREE.BoxGeometry(0.62, 0.3, 0.44), dark, 0, 0, 0));
    this.chest = joint(this.hips, 0, 0.12, 0);
    // starved torso, wide bony shoulders, a hump
    const torso = part(new THREE.CylinderGeometry(0.5, 0.27, 1.0, 7), orange, 0, 0.5, 0); torso.scale.z = 0.68; this.chest.add(torso);
    this.chest.add(part(new THREE.BoxGeometry(1.5, 0.22, 0.44), orange, 0, 0.98, -0.02));
    const hump = part(new THREE.SphereGeometry(0.4, 7, 5), dark, 0, 0.92, -0.24); hump.scale.set(1.3, 0.8, 0.9); this.chest.add(hump);
    for (let i = 0; i < 6; i++) this.chest.add(part(new THREE.ConeGeometry(0.07, 0.38, 4), dark, 0, 0.2 + i * 0.17, -0.36 - Math.sin(i * 0.6) * 0.08).rotateX(-1.25));
    for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) this.chest.add(part(new THREE.BoxGeometry(0.3, 0.035, 0.05), dark, sx * 0.2, 0.34 + i * 0.13, 0.24 - i * 0.012).rotateZ(sx * 0.25));  // ribs
    // the seam down the belly, and what is behind it
    this.chest.add(part(new THREE.BoxGeometry(0.3, 0.6, 0.05), this.mawMat, 0, 0.42, 0.2));
    for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) this.chest.add(part(new THREE.ConeGeometry(0.028, 0.15, 4), tooth, sx * 0.1, 0.18 + i * 0.095, 0.235).rotateZ(sx * Math.PI / 2));
    this.lipL = part(new THREE.BoxGeometry(0.17, 0.66, 0.07), pale, 0.085, 0.42, 0.25); this.lipR = part(new THREE.BoxGeometry(0.17, 0.66, 0.07), pale, -0.085, 0.42, 0.25);
    this.chest.add(this.lipL, this.lipR);

    // a neck that is too long, and a head that is mostly mouth
    this.neck = joint(this.chest, 0, 1.06, 0.06);
    this.neck.add(part(new THREE.CylinderGeometry(0.11, 0.15, 0.36, 6), dark, 0, 0.16, 0));
    this.head = joint(this.neck, 0, 0.34, 0.04);
    this.head.add(part(new THREE.BoxGeometry(0.98, 0.46, 0.74), orange, 0, 0.3, 0));
    this.head.add(part(new THREE.BoxGeometry(0.9, 0.2, 0.5), this.mawMat, 0, 0.0, 0.1));
    for (const s of [-1, 1]) {
      const socket = part(new THREE.SphereGeometry(0.17, 8, 6), black, s * 0.25, 0.34, 0.33); socket.scale.set(1, 1.15, 0.45); this.head.add(socket);
      const pupil = part(new THREE.SphereGeometry(0.034, 6, 5), this.eyeMat, s * 0.25, 0.34, 0.41); pupil.castShadow = false; this.head.add(pupil); this.pupils.push(pupil);
    }
    this.head.add(part(new THREE.ConeGeometry(0.12, 0.44, 4), dark, 0.38, 0.72, -0.08).rotateZ(-0.45));
    this.head.add(part(new THREE.ConeGeometry(0.1, 0.2, 4), dark, -0.38, 0.6, -0.08).rotateZ(1.3));   // the other ear is torn and hangs
    // needle teeth all the way round the upper jaw
    for (let i = 0; i < 13; i++) this.head.add(part(new THREE.ConeGeometry(0.03, 0.2 + (i % 3) * 0.06, 4), tooth, -0.42 + i * 0.07, 0.0, 0.36).rotateX(Math.PI));
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) this.head.add(part(new THREE.ConeGeometry(0.03, 0.2 + (i % 2) * 0.07, 4), tooth, s * 0.46, 0.0, 0.3 - i * 0.12).rotateX(Math.PI));
    this.jaw = joint(this.head, 0, 0.02, -0.3);
    this.jaw.add(part(new THREE.BoxGeometry(0.94, 0.12, 0.72), dark, 0, -0.07, 0.34));
    for (let i = 0; i < 12; i++) this.jaw.add(part(new THREE.ConeGeometry(0.03, 0.18 + (i % 3) * 0.05, 4), tooth, -0.385 + i * 0.07, 0.07, 0.66));
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) this.jaw.add(part(new THREE.ConeGeometry(0.03, 0.17, 4), tooth, s * 0.43, 0.07, 0.58 - i * 0.12));

    const arm = (s: number) => {
      const sh = joint(this.chest, s * 0.78, 0.96, 0);
      sh.add(part(new THREE.CylinderGeometry(0.11, 0.085, 0.86, 5), orange, 0, -0.43, 0));
      const fore = joint(sh, 0, -0.86, 0);
      fore.add(part(new THREE.CylinderGeometry(0.085, 0.12, 0.9, 5), dark, 0, -0.45, 0));
      fore.add(part(new THREE.BoxGeometry(0.26, 0.22, 0.24), orange, 0, -0.98, 0));
      for (let i = 0; i < 4; i++) fore.add(part(new THREE.ConeGeometry(0.032, 0.5, 4), claw, -0.1 + i * 0.066, -1.3, 0.06 + (i % 2) * 0.04).rotateX(Math.PI - 0.2));
      return { sh, fore };
    };
    const L = arm(1), R = arm(-1);
    this.armL = L.sh; this.foreL = L.fore; this.armR = R.sh; this.foreR = R.fore;
    this.bat = part(new THREE.CylinderGeometry(0.075, 0.035, 1.25, 7), lam(0x4a3018), 0, -1.0, 0.6); this.bat.rotation.x = Math.PI / 2; this.foreR.add(this.bat);
    this.ball = part(new THREE.SphereGeometry(0.2, 10, 8), lam(0xa01c12, { flatShading: false }), 0, -1.12, 0.14); this.foreL.add(this.ball);

    const leg = (s: number) => {
      const hip = joint(this.hips, s * 0.22, -0.1, 0);
      hip.add(part(new THREE.CylinderGeometry(0.15, 0.1, 0.6, 5), orange, 0, -0.3, 0));
      const shin = joint(hip, 0, -0.6, 0);
      shin.add(part(new THREE.CylinderGeometry(0.1, 0.08, 0.54, 5), dark, 0, -0.27, 0));
      shin.add(part(new THREE.BoxGeometry(0.22, 0.1, 0.46), orange, 0, -0.52, 0.12));
      for (let i = 0; i < 3; i++) shin.add(part(new THREE.ConeGeometry(0.028, 0.16, 4), claw, -0.07 + i * 0.07, -0.54, 0.4).rotateX(Math.PI / 2));
      return { hip, shin };
    };
    const LL = leg(1), RL = leg(-1);
    this.legL = LL.hip; this.shinL = LL.shin; this.legR = RL.hip; this.shinR = RL.shin;

    this.light = new THREE.PointLight(0xff5a10, 0, 7, 1.6);
    this.light.position.set(0, 2.2, 0.5); this.root.add(this.light);
  }

  /** look: the point his eyes are drawn to (the camera), or null. */
  update(dt: number, b: BobbyState, x: number, y: number, z: number, yaw: number, time: number, firstPerson: boolean, look: THREE.Vector3 | null = null) {
    this.root.visible = !firstPerson;
    this.root.position.set(x, y, z); this.root.rotation.y = yaw + Math.PI;
    const sp = Math.hypot(x - this.lastX, z - this.lastZ) / Math.max(dt, 1e-3);
    this.lastX = x; this.lastZ = z;
    this.speed += (Math.min(sp, 7) - this.speed) * Math.min(1, dt * 8);
    const v = this.speed, frozen = b.st === 'frozen', stun = b.st === 'stunned', hunting = b.st === 'chase';
    const acting = !!b.act || this.scare > 0;
    // on all fours when he is after you
    this.crawl += ((hunting && !acting && !stun ? 1 : 0) - this.crawl) * Math.min(1, dt * 6);
    const cr = this.crawl;
    this.phase += dt * (2.2 + v * (1.5 + cr * 0.5)) * (v > 0.2 ? 1 : 0);
    // stop-motion: outside a chase his pose only changes ten times a second
    const tq = hunting || acting ? time : Math.floor(time * 10) / 10;
    const ph = hunting ? this.phase : Math.floor(this.phase * 2.4) / 2.4;
    const s = Math.sin(ph), c = Math.cos(ph), amp = Math.min(1, v / 2.2) * (0.55 + cr * 0.45);
    const stepIdx = Math.floor(this.phase / Math.PI);
    this.stepped = v > 0.3 && stepIdx !== this.lastStep; this.lastStep = stepIdx;

    this.duck += ((b.duck ? 1 : 0) - this.duck) * Math.min(1, dt * 7);
    const dk = this.duck * (1 - cr), breathe = Math.sin(tq * 1.7) * 0.03;

    // legs
    this.legL.rotation.x = s * amp + dk * -0.75 - cr * 0.5; this.legR.rotation.x = -s * amp + dk * -0.75 - cr * 0.5;
    this.shinL.rotation.x = Math.max(0, -c) * amp * 1.1 + dk * 1.4 + cr * 0.9; this.shinR.rotation.x = Math.max(0, c) * amp * 1.1 + dk * 1.4 + cr * 0.9;
    this.hips.position.y = 1.25 - dk * 0.42 - cr * 0.33 + Math.abs(c) * (0.05 + cr * 0.1) * amp - (stun ? 0.15 : 0) - (frozen ? 0.08 : 0);
    // spine
    let lean = 0.2 + dk * 0.55 + breathe + (stun ? 0.55 : 0) + (frozen ? 0.5 : 0) + cr * 0.95;
    let twist = -s * 0.14 * amp, roll = s * 0.06 * amp;

    // arms hang past his knees; they swing, reach, or become front legs
    let rx = -s * amp * 0.7 + 0.12, lx = s * amp * 0.7 + 0.12, rf = -0.18 - amp * 0.25, lf = -0.18 - amp * 0.25, rz = -0.1, lz = 0.1;
    if (cr > 0.02) {
      const g = cr, reach = -(0.2 + 0.95) - 0.25;
      rx = rx * (1 - g) + (reach + s * 0.75) * g; lx = lx * (1 - g) + (reach - s * 0.75) * g;
      rf = rf * (1 - g) + (-0.35 - Math.max(0, c) * 0.5) * g; lf = lf * (1 - g) + (-0.35 - Math.max(0, -c) * 0.5) * g;
      rz = -0.1 - 0.25 * g; lz = 0.1 + 0.25 * g;
    }
    let gape = 0.1 + Math.abs(breathe) * 2, belly = 0;
    if (hunting) { gape = 0.55 + Math.sin(time * 11) * 0.15; belly = 0.5 + Math.sin(time * 7) * 0.3; }
    if (b.st === 'alert') { gape = 0.3; belly = 0.25; }
    if (b.act === 'swing') {
      const t = b.actT / C.MELEE_WINDUP;
      if (t < 1) { rx = -2.8 * t; rf = -0.8 * t; lean -= 0.2 * t; }
      else { const k = Math.min(1, (t - 1) * 3.5); rx = -2.8 + 3.9 * k; rf = -0.8 + 0.7 * k; lean += 0.6 * k; }
      gape = 0.8; belly = 0.8;
    } else if (b.act === 'throw') {
      const t = b.actT / C.THROW_WINDUP;
      if (t < 1) { lx = 1.2 * t; lf = -1.2 * t; twist += 0.5 * t; }
      else { const k = Math.min(1, (t - 1) * 4); lx = 1.2 - 3.3 * k; lf = -1.2 + 1.1 * k; twist += 0.5 - 0.9 * k; }
      gape = 0.6;
    } else if (b.act === 'open') {
      const t = Math.min(1, b.actT / C.OPEN_TIME);
      rx = lx = -1.45 * Math.min(1, t * 2); rf = lf = -0.3 - Math.sin(time * 26) * 0.25; lean += 0.3; gape = 0.95; belly = 1;
    } else if (b.act === 'smash') {
      const t = b.actT / C.SMASH_WINDUP;
      if (t < 1) { const u = Math.min(1, t * 1.6); rx = lx = -2.95 * u + Math.sin(time * 34) * 0.05; rf = lf = -0.5; lean -= 0.35 * u; }
      else { const k = Math.min(1, (t - 1) * 9); rx = lx = -2.95 + 4.1 * k; rf = lf = -0.5 + 0.4 * k; lean += 0.8 * k; }
      gape = 1; belly = 1;
    } else if (this.scare > 0) { rx = lx = -1.75 + Math.sin(time * 40) * 0.05; rf = lf = -0.55; rz = -0.75; lz = 0.75; lean = 0.35; gape = 1.15; belly = 1; }
    else if (frozen) { rx = lx = 0.15; rf = lf = -0.05; gape = 0.02; }
    else if (stun) { gape = 0.7; }
    if (b.st === 'search' && !b.moving && v < 0.2 && !acting) { lean += 0.45; gape = 0.35 + Math.sin(tq * 9) * 0.1; }   // leaning in to peer at a hiding spot

    this.chest.rotation.set(lean, twist, roll);
    this.armR.rotation.set(rx, 0, rz); this.armL.rotation.set(lx, 0, lz);
    this.foreR.rotation.x = rf; this.foreL.rotation.x = lf;
    this.jaw.rotation.x = gape;
    this.lipL.position.x = 0.085 + belly * 0.13; this.lipR.position.x = -0.085 - belly * 0.13;
    const glow = Math.max(gape, belly);
    this.mawMat.color.setRGB(0.06 + glow * 0.9, 0.01 + glow * 0.16, 0);
    this.bat.visible = !this.ghost; this.ball.visible = !this.ghost && (b.throwCd <= 0 || (b.act === 'throw' && b.actT < C.THROW_WINDUP));

    // head: it finds you and stays on you, whatever the body is doing
    let wantYaw = 0, wantPitch = -lean * 0.75 + 0.05, wantTilt = 0, track = false;
    if (look && !frozen && !stun) {
      this.root.updateMatrixWorld();
      const l = this.local.copy(look); this.root.worldToLocal(l);
      const d = Math.hypot(l.x, l.z);
      track = this.scare > 0 || hunting || b.st === 'alert' || b.alert > 0.05 || d < 7;
      if (track && d < 30 && l.z > -d * 0.75) {
        wantYaw = Math.max(-1.5, Math.min(1.5, Math.atan2(l.x, l.z))) - twist;
        wantPitch = -lean - Math.atan2(l.y - (this.hips.position.y + 1.5 * Math.cos(lean)), Math.max(d, 0.5)) * 1.0;
        wantTilt = b.st === 'alert' ? 0.55 : hunting ? Math.sin(time * 3) * 0.25 : 0.2;
      } else track = false;
    }
    if (!track) {
      if (b.st === 'listen' || b.st === 'investigate' || b.st === 'search') wantYaw = Math.sin(tq * 1.3) * 0.9;
      if (stun) { wantYaw = Math.sin(time * 15) * 0.3; wantPitch = 0.3; }
      if (frozen) { wantPitch = 0.55; wantTilt = 0.35; }
    }
    // he does not turn his head. It snaps.
    const snap = hunting || this.scare > 0 ? 1 : Math.floor(time * 10) !== Math.floor((time - dt) * 10) ? 0.75 : 0;
    this.headYaw += (wantYaw - this.headYaw) * snap; this.headPitch += (wantPitch - this.headPitch) * snap; this.tilt += (wantTilt - this.tilt) * snap;
    if ((this.twitchT -= dt) <= 0 && !frozen) { this.twitchT = 1.2 + Math.random() * 4; this.twitch = 1; this.twitchDir = Math.random() < 0.5 ? -1 : 1; }
    this.twitch = Math.max(0, this.twitch - dt * 6);
    const tw = this.twitch > 0 ? Math.sin(this.twitch * Math.PI) * 0.7 * this.twitchDir : 0;
    this.neck.rotation.set(this.headPitch * 0.5, this.headYaw * 0.5, 0);
    this.head.rotation.set(this.headPitch * 0.5, this.headYaw * 0.5, this.tilt + tw);

    // eyes: dead while frozen, pale pinpricks on patrol, red and wide when he has you
    const hot = hunting || this.scare > 0 ? 1 : b.alert;
    if (frozen) this.eyeMat.color.setRGB(0.05, 0.04, 0.03);
    else this.eyeMat.color.setRGB(1, 0.95 - hot * 0.85, 0.75 - hot * 0.72);
    const ps = frozen ? 0.6 : 1 + hot * 0.35;      // pinpricks, even up close
    for (const p of this.pupils) p.scale.setScalar(ps);
    this.light.intensity = firstPerson || this.ghost ? 0 : frozen ? 0.25 : 1.4 + hot * 3 + Math.sin(time * 23) * 0.2 + (this.scare > 0 ? 1.5 : 0);
    this.light.color.setRGB(1, 0.36 - hot * 0.26, 0.06);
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
