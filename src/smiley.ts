import * as THREE from "three";
import { AABB, ClinicBarrier } from "./types";

export type SmileyState = "patrol" | "chase" | "search" | "staggered" | "defeated";

export class SmileyEntity {
  public group: THREE.Group;
  public pos = new THREE.Vector3(0, 0, -6);
  public hp = 140;
  public maxHp = 140;
  public state: SmileyState = "patrol";
  public staggerTimer = 0;
  public attackCooldown = 0;
  public damagedOnce = false;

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
  private armL: THREE.Mesh;
  private armR: THREE.Mesh;

  constructor(scene: THREE.Scene, faceTex: THREE.Texture) {
    this.group = new THREE.Group();

    const bodyMat = new THREE.MeshLambertMaterial({ color: 0x110e14 });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.55, 0.42), bodyMat);
    torso.position.y = 1.55;
    this.group.add(torso);

    const legGeo = new THREE.BoxGeometry(0.22, 1.05, 0.24);
    const legL = new THREE.Mesh(legGeo, bodyMat);
    legL.position.set(-0.2, 0.52, 0);
    const legR = new THREE.Mesh(legGeo, bodyMat);
    legR.position.set(0.2, 0.52, 0);
    this.group.add(legL, legR);

    // Long creepy furry arms
    const armGeo = new THREE.BoxGeometry(0.18, 1.45, 0.2);
    this.armL = new THREE.Mesh(armGeo, bodyMat);
    this.armL.position.set(-0.48, 1.55, 0.15);
    this.armR = new THREE.Mesh(armGeo, bodyMat);
    this.armR.position.set(0.48, 1.55, 0.15);
    this.group.add(this.armL, this.armR);

    // Skull-grin head
    const headMats = [
      bodyMat,
      bodyMat,
      bodyMat,
      bodyMat,
      bodyMat, // +Z front: covered by the real-face plate below
      bodyMat,
    ];
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.56), headMats);
    head.position.y = 2.55;
    this.group.add(head);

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
    face.position.set(0, 2.6, 0.36);
    face.renderOrder = 2;
    this.group.add(face);

    this.group.position.copy(this.pos);
    scene.add(this.group);
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.state = "patrol";
    this.staggerTimer = 0;
    this.attackCooldown = 0;
    this.damagedOnce = false;
    this.pos.set(0, 0, -6.5);
    this.wpIndex = 0;
    this.group.visible = true;
    this.group.position.copy(this.pos);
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

  public takeDamage(amount: number, staggerSec: number, knockFrom?: THREE.Vector3): boolean {
    if (this.state === "defeated") return false;
    this.damagedOnce = true;
    this.hp = Math.max(0, this.hp - amount);
    this.staggerTimer = Math.max(this.staggerTimer, staggerSec);
    this.state = this.hp <= 0 ? "defeated" : "staggered";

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
    const distToPlayer = Math.hypot(playerPos.x - this.pos.x, playerPos.z - this.pos.z);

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
    }

    // Check if Smiley trips over a fallen orange Clinic barrier!
    for (const b of barriers) {
      if (b.state === "fallen") {
        if (Math.abs(this.pos.x - b.x) < 0.75 && Math.abs(this.pos.z - b.z) < 1.2) {
          this.staggerTimer = 3.2;
          this.state = "staggered";
          b.state = "inactive";
          b.mesh.visible = false;
          onBarrierTrip();
          break;
        }
      }
    }

    // Stalking animation
    this.group.position.set(this.pos.x, Math.abs(Math.sin(time * 7)) * 0.08, this.pos.z);
    this.armL.rotation.x = -0.35 + Math.sin(time * 7) * 0.4;
    this.armR.rotation.x = -0.35 - Math.sin(time * 7) * 0.4;

    // Melee hit if close to unhidden player
    if (!playerHidden && distToPlayer < 1.35 && this.attackCooldown <= 0) {
      this.attackCooldown = 1.35;
      onHitPlayer(34);
    }

    return { canSeePlayer: canSee, distToPlayer };
  }
}
