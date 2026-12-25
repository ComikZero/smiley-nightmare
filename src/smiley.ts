import * as THREE from "three";
import { AABB, ClinicBarrier } from "./types";

export type SmileyState = "patrol" | "chase" | "search" | "staggered" | "defeated";

interface Pose {
  bodyY: number; // vertical offset of the whole rig (crouch lowers it)
  lean: number; // forward pitch of the upper body
  twist: number; // torso yaw
  roll: number; // torso side roll
  headPitch: number;
  headYaw: number;
  headRoll: number; // side-to-side head tilt
  armLX: number;
  armRX: number;
  armLZ: number;
  armRZ: number;
  armStretch: number;
  legLX: number;
  legRX: number;
  crouch: number; // 0..1 knee bend / hunch
}

const zeroPose = (): Pose => ({
  bodyY: 0,
  lean: 0,
  twist: 0,
  roll: 0,
  headPitch: 0,
  headYaw: 0,
  headRoll: 0,
  armLX: 0,
  armRX: 0,
  armLZ: 0.08,
  armRZ: -0.08,
  armStretch: 1,
  legLX: 0,
  legRX: 0,
  crouch: 0,
});

export class SmileyEntity {
  public group: THREE.Group;
  public pos = new THREE.Vector3(0, 0, -6);
  public hp = 140;
  public maxHp = 140;
  public state: SmileyState = "patrol";
  public staggerTimer = 0;
  public attackCooldown = 0;
  public damagedOnce = false;
  /** False until the player finds the first clue: Smiley is not in the world yet. */
  public spawned = false;

  private waypoints: THREE.Vector3[] = [
    new THREE.Vector3(0, 0, -13),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, 12.5),
    new THREE.Vector3(-8, 0, 12.5),
    new THREE.Vector3(-12, 0, -9.5),
    new THREE.Vector3(12, 0, 9.6),
    new THREE.Vector3(12, 0, -10),
  ];
  private wpIndex = 0;
  private lastKnownPlayer = new THREE.Vector3();
  private searchTimer = 0;

  // Rig
  private rig: THREE.Group; // vertical bob / crouch
  private upper: THREE.Group; // lean / twist / roll, pivots at hips
  private torsoPivot: THREE.Group; // breathing
  private headPivot: THREE.Group;
  private armL: THREE.Group;
  private armR: THREE.Group;
  private legL: THREE.Group;
  private legR: THREE.Group;

  // Animation state
  private pose: Pose = zeroPose();
  private gait = 0;
  private animTime = 0;
  private moveSpeed = 0;
  private lungeTimer = 0; // attack swipe
  private flinchTimer = 0; // hit recoil
  private twitchTimer = 2;
  private twitch = 0;
  private twitchDir = 1;
  private crawlAmount = 0;
  public crawling = false;
  public animLabel = "idle";

  constructor(scene: THREE.Scene, _faceTex?: THREE.Texture) {
    this.group = new THREE.Group();
    this.rig = new THREE.Group();
    this.group.add(this.rig);

    const bodyMat = new THREE.MeshLambertMaterial({ color: 0x110e14 });
    const furMat = new THREE.MeshLambertMaterial({ color: 0x17121a });

    // Legs pivot at the hips
    this.legL = new THREE.Group();
    this.legL.position.set(-0.2, 1.05, 0);
    this.legR = new THREE.Group();
    this.legR.position.set(0.2, 1.05, 0);
    const legGeo = new THREE.BoxGeometry(0.22, 1.05, 0.24);
    legGeo.translate(0, -0.525, 0);
    const footGeo = new THREE.BoxGeometry(0.24, 0.1, 0.4);
    const legLMesh = new THREE.Mesh(legGeo, bodyMat);
    const legRMesh = new THREE.Mesh(legGeo, bodyMat);
    const footL = new THREE.Mesh(footGeo, furMat);
    footL.position.set(0, -1.0, 0.08);
    const footR = footL.clone();
    this.legL.add(legLMesh, footL);
    this.legR.add(legRMesh, footR);
    this.rig.add(this.legL, this.legR);

    // Upper body pivots at the hips
    this.upper = new THREE.Group();
    this.upper.position.set(0, 1.02, 0);
    this.rig.add(this.upper);

    this.torsoPivot = new THREE.Group();
    this.upper.add(this.torsoPivot);
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.55, 0.42), bodyMat);
    torso.position.y = 0.53;
    this.torsoPivot.add(torso);
    // Hunched shoulder hump
    const hump = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.26, 0.46), furMat);
    hump.position.set(0, 1.22, -0.04);
    this.torsoPivot.add(hump);

    // Long creepy furry arms, pivoting at the shoulders, with clawed hands
    const armGeo = new THREE.BoxGeometry(0.18, 1.45, 0.2);
    armGeo.translate(0, -0.72, 0);
    const handGeo = new THREE.BoxGeometry(0.2, 0.2, 0.22);
    const clawGeo = new THREE.ConeGeometry(0.035, 0.26, 4);
    const clawMat = new THREE.MeshLambertMaterial({ color: 0xcfc6b6 });
    const makeArm = () => {
      const pivot = new THREE.Group();
      const limb = new THREE.Mesh(armGeo, bodyMat);
      const hand = new THREE.Mesh(handGeo, furMat);
      hand.position.y = -1.5;
      pivot.add(limb, hand);
      for (let i = -1; i <= 1; i++) {
        const claw = new THREE.Mesh(clawGeo, clawMat);
        claw.rotation.x = Math.PI;
        claw.position.set(i * 0.065, -1.7, 0.05);
        pivot.add(claw);
      }
      return pivot;
    };
    this.armL = makeArm();
    this.armL.position.set(-0.48, 1.25, 0.05);
    this.armR = makeArm();
    this.armR.position.set(0.48, 1.25, 0.05);
    this.upper.add(this.armL, this.armR);

    // Head pivot at the neck
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 1.3, 0.02);
    this.upper.add(this.headPivot);

    const headMats = [
      bodyMat,
      bodyMat,
      bodyMat,
      bodyMat,
      bodyMat, // +Z front: covered by the real-face plate below
      bodyMat,
    ];
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.56), headMats);
    head.position.y = 0.23;
    this.headPivot.add(head);
    // Matted fur mane framing the face
    const mane = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.5, 0.62), furMat);
    mane.position.set(0, 0.42, -0.06);
    this.headPivot.add(mane);

    // Real Smiley face (cropped from Com's portrait) on a slightly curved plate
    // in front of the head, with soft alpha edges so the fur blends into the head.
    const facePlate = new THREE.PlaneGeometry(1.08, 1.08, 12, 12);
    const pos = facePlate.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      pos.setZ(i, -0.22 * (x * x + y * y));
    }
    facePlate.computeVertexNormals();
    const realFace = new THREE.TextureLoader().load("./smiley-face.png");
    realFace.colorSpace = THREE.SRGBColorSpace;
    const faceMat = new THREE.MeshBasicMaterial({
      map: realFace,
      transparent: true,
      alphaTest: 0.05,
      depthWrite: false,
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    const face = new THREE.Mesh(facePlate, faceMat);
    face.position.set(0, 0.28, 0.36);
    face.renderOrder = 2;
    this.headPivot.add(face);

    this.group.position.copy(this.pos);
    scene.add(this.group);
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.state = "patrol";
    this.staggerTimer = 0;
    this.attackCooldown = 0;
    this.damagedOnce = false;
    this.spawned = false;
    this.pos.set(0, 0, -6.5);
    this.wpIndex = 0;
    this.group.visible = false;
    this.group.position.y = 0;
    this.group.position.copy(this.pos);
    this.lungeTimer = 0;
    this.flinchTimer = 0;
    this.crawlAmount = 0;
    this.pose = zeroPose();
  }

  /** Trigger the attack / lunge swipe animation (called when he strikes the player). */
  public triggerLunge(): void {
    this.lungeTimer = 0.62;
  }

  public hasLineOfSight(target: THREE.Vector3, colliders: AABB[]): boolean {
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 20) return false;
    const steps = Math.max(4, Math.ceil(dist / 0.55));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = this.pos.x + dx * t;
      const sz = this.pos.z + dz * t;
      for (const c of colliders) {
        if (c.tag === "barrier") continue;
        if (sx >= c.minX && sx <= c.maxX && sz >= c.minZ && sz <= c.maxZ) {
          return false;
        }
      }
    }
    return true;
  }

  /** Put Smiley into the world at a given spot (after the first clue, or when the mimic is exposed). */
  public spawnAt(x: number, z: number): void {
    this.spawned = true;
    this.pos.set(x, 0, z);
    this.group.position.set(x, 0, z);
    this.group.visible = this.state !== "defeated";
    if (this.state !== "defeated") this.state = "patrol";
  }

  public takeDamage(amount: number, staggerSec: number, knockFrom?: THREE.Vector3): boolean {
    if (this.state === "defeated" || !this.spawned) return false;
    this.damagedOnce = true;
    this.hp = Math.max(0, this.hp - amount);
    this.staggerTimer = Math.max(this.staggerTimer, staggerSec);
    this.state = this.hp <= 0 ? "defeated" : "staggered";
    this.flinchTimer = 0.55;
    this.lungeTimer = 0;

    if (knockFrom) {
      const dx = this.pos.x - knockFrom.x;
      const dz = this.pos.z - knockFrom.z;
      const len = Math.hypot(dx, dz) || 1;
      this.pos.x += (dx / len) * 1.1;
      this.pos.z += (dz / len) * 1.1;
    }

    if (this.hp <= 0) {
      this.group.visible = false;
      return true;
    }
    return false;
  }

  public update(
    dt: number,
    time: number,
    playerPos: THREE.Vector3,
    playerHidden: boolean,
    colliders: AABB[],
    barriers: ClinicBarrier[],
    onHitPlayer: (dmg: number) => void,
    onBarrierTrip: () => void
  ): { canSeePlayer: boolean; distToPlayer: number } {
    if (!this.spawned) {
      this.group.visible = false;
      return { canSeePlayer: false, distToPlayer: 999 };
    }
    const distToPlayer = Math.hypot(playerPos.x - this.pos.x, playerPos.z - this.pos.z);
    const before = { x: this.pos.x, z: this.pos.z };
    let result: { canSeePlayer: boolean; distToPlayer: number };

    if (this.state === "defeated") {
      return { canSeePlayer: false, distToPlayer: 999 };
    }

    if (this.attackCooldown > 0) this.attackCooldown -= dt;

    if (this.staggerTimer > 0) {
      this.staggerTimer -= dt;
      this.group.position.set(
        this.pos.x + Math.sin(time * 38) * 0.08,
        0,
        this.pos.z
      );
      if (this.staggerTimer <= 0) {
        this.state = "chase";
      }
      this.animate(dt, time, playerPos, playerHidden, distToPlayer, 0);
      return { canSeePlayer: false, distToPlayer };
    }

    const canSee = !playerHidden && distToPlayer < 17 && this.hasLineOfSight(playerPos, colliders);

    if (canSee) {
      this.state = "chase";
      this.lastKnownPlayer.copy(playerPos);
      this.searchTimer = 5.0;
    } else if (this.state === "chase") {
      this.state = "search";
      this.searchTimer = 4.5;
    }

    let target: THREE.Vector3;
    let speed = 2.65;

    if (this.state === "chase") {
      target = playerPos;
      speed = 4.05;
    } else if (this.state === "search") {
      target = this.lastKnownPlayer;
      speed = 3.1;
      this.searchTimer -= dt;
      if (this.searchTimer <= 0 || Math.hypot(target.x - this.pos.x, target.z - this.pos.z) < 0.8) {
        this.state = "patrol";
      }
    } else {
      target = this.waypoints[this.wpIndex];
      if (Math.hypot(target.x - this.pos.x, target.z - this.pos.z) < 0.9) {
        this.wpIndex = (this.wpIndex + 1) % this.waypoints.length;
        target = this.waypoints[this.wpIndex];
      }
    }

    // When the player is hidden, prowl toward their hiding spot slowly once close.
    if (playerHidden && distToPlayer < 6) speed = Math.min(speed, 1.6);

    // Move towards target with simple wall slide
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.15) {
      const vx = (dx / d) * speed * dt;
      const vz = (dz / d) * speed * dt;
      const tryX = this.pos.x + vx;
      const tryZ = this.pos.z + vz;

      const blocked = (x: number, z: number) => {
        const r = 0.42;
        for (const c of colliders) {
          if (c.tag === "barrier") continue;
          if (x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ) {
            return true;
          }
        }
        return false;
      };

      if (!blocked(tryX, this.pos.z)) this.pos.x = tryX;
      if (!blocked(this.pos.x, tryZ)) this.pos.z = tryZ;

      this.group.rotation.y = Math.atan2(dx, dz);
    } else if (playerHidden && distToPlayer < 7) {
      // Standing by the hiding spot: turn to face it.
      const fx = playerPos.x - this.pos.x;
      const fz = playerPos.z - this.pos.z;
      if (Math.hypot(fx, fz) > 0.05) this.group.rotation.y = Math.atan2(fx, fz);
    }

    // Check if Smiley trips over a fallen orange Clinic barrier!
    for (const b of barriers) {
      if (b.state === "fallen") {
        if (Math.abs(this.pos.x - b.x) < 0.75 && Math.abs(this.pos.z - b.z) < 1.2) {
          this.staggerTimer = 3.2;
          this.state = "staggered";
          this.flinchTimer = 0.7;
          b.state = "inactive";
          b.mesh.visible = false;
          onBarrierTrip();
          break;
        }
      }
    }

    this.group.position.set(this.pos.x, 0, this.pos.z);

    // Melee hit if close to unhidden player
    if (!playerHidden && distToPlayer < 1.35 && this.attackCooldown <= 0) {
      this.attackCooldown = 1.35;
      this.triggerLunge();
      onHitPlayer(34);
    }

    const moved = Math.hypot(this.pos.x - before.x, this.pos.z - before.z);
    result = { canSeePlayer: canSee, distToPlayer };
    this.animate(dt, time, playerPos, playerHidden, distToPlayer, dt > 0 ? moved / dt : 0);
    return result;
  }

  /**
   * Jumpscare kill pose. t = seconds into the kill sequence.
   * variant: "catch" (lunge + both arms grab), "ambush" (low crawl, arms reaching), "eyes" (tilted head surge, hands slam in).
   */
  public poseKill(t: number, variant: "catch" | "ambush" | "eyes"): void {
    const grab = Math.min(1, Math.max(0, (t - 0.18) / 0.32));
    const g = 1 - Math.pow(1 - grab, 3);
    const shake = t > 0.3 ? 1 : t / 0.3;
    // Manic head snap back and forth
    const snap = Math.sin(t * 47) * 0.55 + Math.sin(t * 31 + 1.1) * 0.25;
    this.rig.position.y = 0;
    this.upper.rotation.set(0, 0, 0);
    this.torsoPivot.scale.set(1, 1, 1);
    if (variant === "ambush") {
      // Low crawl: body pitched forward, arms reaching ahead past the bed frame
      this.rig.position.y = -0.55;
      this.upper.rotation.x = 1.05 + Math.sin(t * 23) * 0.06 * shake;
      this.headPivot.rotation.set(-0.95 + Math.sin(t * 39) * 0.12 * shake, snap * 0.5 * shake, snap * 0.8 * shake);
      this.armL.rotation.set(-2.55 + (1 - g) * 0.6, 0, 0.25 - g * 0.35);
      this.armR.rotation.set(-2.55 + (1 - g) * 0.6, 0, -0.25 + g * 0.35);
      this.legL.rotation.x = 1.2;
      this.legR.rotation.x = 1.0;
    } else if (variant === "eyes") {
      this.upper.rotation.x = 0.35 + g * 0.25;
      this.headPivot.rotation.set(0.1, snap * 0.45 * shake, 0.55 + snap * 0.7 * shake);
      this.armL.rotation.set(-1.35 - g * 0.25, 0, 1.15 - g * 0.95);
      this.armR.rotation.set(-1.35 - g * 0.25, 0, -1.15 + g * 0.95);
      this.legL.rotation.x = 0;
      this.legR.rotation.x = 0;
    } else {
      this.upper.rotation.x = 0.3 + g * 0.3;
      this.headPivot.rotation.set(0.05, snap * 0.5 * shake, snap * 0.9 * shake);
      // Arms whip in from the sides to grab the camera
      this.armL.rotation.set(-1.2 - g * 0.45, 0, 1.35 - g * 1.1 + Math.sin(t * 41) * 0.08 * shake);
      this.armR.rotation.set(-1.2 - g * 0.45, 0, -1.35 + g * 1.1 - Math.sin(t * 37) * 0.08 * shake);
      this.legL.rotation.x = 0;
      this.legR.rotation.x = 0;
    }
    const stretch = 1 + g * 0.35;
    this.armL.scale.set(1, stretch, 1);
    this.armR.scale.set(1, stretch, 1);
  }

  /** Restore neutral rig offsets after a kill sequence. */
  public clearKillPose(): void {
    this.rig.position.y = 0;
    this.upper.rotation.set(0, 0, 0);
    this.headPivot.rotation.set(0, 0, 0);
    this.armL.rotation.set(0, 0, 0.08);
    this.armR.rotation.set(0, 0, -0.08);
    this.armL.scale.set(1, 1, 1);
    this.armR.scale.set(1, 1, 1);
    this.legL.rotation.x = 0;
    this.legR.rotation.x = 0;
    this.group.position.y = 0;
  }

  /** State-driven procedural animation with smooth blending between poses. */
  private animate(
    dt: number,
    _time: number,
    playerPos: THREE.Vector3,
    playerHidden: boolean,
    distToPlayer: number,
    speed: number
  ): void {
    this.animTime += dt;
    const t = this.animTime;
    this.moveSpeed += (speed - this.moveSpeed) * Math.min(1, dt * 6);
    const moving = Math.min(1, this.moveSpeed / 2.6);
    const sprint = this.state === "chase" ? Math.min(1, this.moveSpeed / 4.0) : 0;

    // Gait phase follows actual movement; asymmetric creepy timing.
    this.gait += dt * (3.2 + this.moveSpeed * 1.55);

    // Crawl / crouch when approaching or peering at a hiding spot.
    const wantCrawl = playerHidden && distToPlayer < 5.5 && this.state !== "staggered" ? 1 : 0;
    this.crawlAmount += (wantCrawl - this.crawlAmount) * Math.min(1, dt * 3.5);
    this.crawling = this.crawlAmount > 0.5;

    // Eerie head twitch at irregular intervals
    this.twitchTimer -= dt;
    if (this.twitchTimer <= 0) {
      this.twitch = 1;
      this.twitchDir = Math.random() < 0.5 ? -1 : 1;
      this.twitchTimer = 1.6 + Math.random() * 3.2;
    }
    this.twitch = Math.max(0, this.twitch - dt * 5.5);
    const twitchKick = Math.sin(this.twitch * Math.PI) * this.twitchDir;

    const target = zeroPose();
    const g = this.gait;
    const breath = Math.sin(t * 1.7);

    if (this.state === "staggered") {
      // Hit-stun recoil & flinch
      this.animLabel = "staggered";
      const f = Math.min(1, this.flinchTimer / 0.55);
      target.lean = -0.42 - 0.25 * f;
      target.roll = Math.sin(t * 30) * 0.05;
      target.headPitch = -0.45 * f - 0.1;
      target.headRoll = 0.25 * this.twitchDir;
      target.armLX = 0.55;
      target.armRX = 0.35;
      target.armLZ = 0.55;
      target.armRZ = -0.55;
      target.legLX = -0.15;
      target.legRX = 0.2;
      target.bodyY = -0.08;
    } else if (this.crawlAmount > 0.05) {
      // Low crawl / crouch toward the hiding spot
      this.animLabel = "crawl";
      const c = this.crawlAmount;
      const crawl = Math.sin(g * 0.8);
      target.crouch = c;
      target.bodyY = -0.62 * c;
      target.lean = 0.95 * c + 0.12;
      target.headPitch = -0.75 * c + Math.sin(t * 0.9) * 0.05; // cranes head up to peer
      target.headRoll = Math.sin(t * 0.7) * 0.35 * c + twitchKick * 0.12;
      target.armLX = -1.25 * c + crawl * 0.35 * moving;
      target.armRX = -1.25 * c - crawl * 0.35 * moving;
      target.armLZ = 0.25;
      target.armRZ = -0.25;
      target.legLX = -0.9 * c + crawl * 0.3 * moving;
      target.legRX = -0.9 * c - crawl * 0.3 * moving;
      target.twist = crawl * 0.08;
    } else if (sprint > 0.05) {
      // Pursuit sprint: forward lean, long clawed arms reaching / pumping
      this.animLabel = "sprint";
      const s = Math.sin(g * 1.25);
      target.lean = 0.38 * sprint + 0.08;
      target.headPitch = -0.22 * sprint;
      target.headRoll = Math.sin(t * 2.3) * 0.08 + twitchKick * 0.18;
      target.armLX = -1.35 * sprint - s * 0.35;
      target.armRX = -1.35 * sprint + s * 0.35;
      target.armLZ = 0.12 + Math.sin(t * 9) * 0.05;
      target.armRZ = -0.12 - Math.sin(t * 9 + 1) * 0.05;
      target.legLX = s * 0.85 * sprint;
      target.legRX = -s * 0.85 * sprint;
      target.twist = s * 0.12;
      target.bodyY = Math.abs(Math.cos(g * 1.25)) * 0.12 * sprint;
    } else {
      // Idle / stalking prowl: asymmetric creepy gait, hunched shoulders, slow head tilt
      this.animLabel = moving > 0.1 ? "prowl" : "idle";
      const s = Math.sin(g);
      const sAsym = Math.sin(g + 0.55) * 0.75; // right side lags and is shorter
      target.lean = 0.16 + 0.04 * moving;
      target.roll = s * 0.06 * moving + Math.sin(t * 0.6) * 0.03;
      target.twist = s * 0.1 * moving;
      target.headRoll = Math.sin(t * 0.55) * 0.28 + twitchKick * 0.22;
      target.headYaw = Math.sin(t * 0.37) * 0.18;
      target.headPitch = 0.08 + Math.sin(t * 0.8) * 0.05;
      target.armLX = -0.25 + s * 0.45 * moving;
      target.armRX = -0.25 - sAsym * 0.45 * moving + Math.sin(t * 1.1) * 0.06;
      target.armLZ = 0.1 + Math.sin(t * 0.9) * 0.04;
      target.armRZ = -0.1;
      target.legLX = s * 0.6 * moving;
      target.legRX = -sAsym * 0.6 * moving;
      target.bodyY = Math.abs(Math.sin(g)) * 0.07 * moving;
    }

    // Long stretching-arm reach when near the player (hallways / clinic)
    if (this.state !== "staggered" && this.crawlAmount < 0.5 && !playerHidden && distToPlayer < 4.2 && distToPlayer > 1.2) {
      const reach = Math.min(1, (4.2 - distToPlayer) / 2.6);
      target.armStretch = 1 + reach * 0.75;
      target.armLX = target.armLX * (1 - reach) + -1.5 * reach;
      target.armRX = target.armRX * (1 - reach) + -1.5 * reach;
      target.armLZ = target.armLZ * (1 - reach) + -0.12 * reach;
      target.armRZ = target.armRZ * (1 - reach) + 0.12 * reach;
      target.lean += 0.12 * reach;
    }

    // Attack / lunge swipe: wind-up then slash toward the camera
    if (this.lungeTimer > 0) {
      this.lungeTimer = Math.max(0, this.lungeTimer - dt);
      this.animLabel = "lunge";
      const p = 1 - this.lungeTimer / 0.62; // 0..1
      if (p < 0.38) {
        const w = p / 0.38; // wind-up
        target.armRX = 0.9 * w - 0.3;
        target.armRZ = -0.9 * w;
        target.armLX = -0.9 * w;
        target.lean = 0.1 - 0.2 * w;
        target.twist = -0.35 * w;
        target.headPitch = -0.1;
      } else {
        const s = Math.min(1, (p - 0.38) / 0.3); // slash
        const e = 1 - Math.pow(1 - s, 3);
        target.armRX = 0.9 - 2.6 * e;
        target.armRZ = -0.9 + 1.3 * e;
        target.armLX = -0.9 - 0.6 * e;
        target.lean = -0.1 + 0.55 * e;
        target.twist = -0.35 + 0.7 * e;
        target.armStretch = 1 + 0.35 * e;
      }
    }

    // Flinch overlay right after being struck
    if (this.flinchTimer > 0) {
      this.flinchTimer = Math.max(0, this.flinchTimer - dt);
      if (this.state !== "staggered") {
        const f = this.flinchTimer / 0.55;
        target.lean -= 0.35 * f;
        target.headPitch -= 0.3 * f;
      }
    }

    // Smooth blending toward the target pose
    const k = Math.min(1, dt * (this.lungeTimer > 0 ? 22 : 9));
    const P = this.pose;
    (Object.keys(target) as (keyof Pose)[]).forEach((key) => {
      P[key] += (target[key] - P[key]) * k;
    });

    // Apply pose
    const crouch = P.crouch;
    this.rig.position.y = P.bodyY;
    this.upper.rotation.set(P.lean + crouch * 0.0, P.twist, P.roll);
    // Breathing / ribcage heave
    const heave = 1 + breath * 0.035;
    this.torsoPivot.scale.set(1 + breath * 0.025, heave, 1 + breath * 0.04);
    this.headPivot.rotation.set(P.headPitch, P.headYaw, P.headRoll + twitchKick * 0.05);
    this.headPivot.position.y = 1.3 + breath * 0.015;

    this.armL.rotation.set(P.armLX, 0, P.armLZ);
    this.armR.rotation.set(P.armRX, 0, P.armRZ);
    this.armL.scale.y = P.armStretch;
    this.armR.scale.y = P.armStretch;

    // Crouch folds the legs: thighs swing forward, shins would tuck; approximate by
    // rotating legs and dropping the rig (already in bodyY).
    this.legL.rotation.x = P.legLX + crouch * 0.9;
    this.legR.rotation.x = P.legRX + crouch * 0.9;
    this.legL.rotation.z = crouch * 0.25;
    this.legR.rotation.z = -crouch * 0.25;

    // Face the player a touch with the head when close
    if (distToPlayer < 6 && this.state !== "staggered") {
      const fx = playerPos.x - this.pos.x;
      const fz = playerPos.z - this.pos.z;
      let rel = Math.atan2(fx, fz) - this.group.rotation.y;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      this.headPivot.rotation.y += Math.max(-0.6, Math.min(0.6, rel)) * 0.6;
    }
  }
}
