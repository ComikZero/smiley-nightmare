import * as THREE from "three";

export type QualityLevel = "low" | "medium" | "high";

export type WeaponId = "dumbbell" | "lantern" | "wrench" | "ironbar";

export interface WeaponDef {
  id: WeaponId;
  slot: number;
  name: string;
  shortName: string;
  damage: number;
  range: number;
  cooldown: number;
  stagger: number;
  throwable?: boolean;
  lightBoost?: boolean;
  description: string;
}

export interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  tag?: string;
}

export interface FloorHole {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  worldTheme: "snow" | "forest" | "city" | "beach";
  mesh: THREE.Group;
}

export interface HidingSpot {
  id: string;
  label: string;
  x: number;
  z: number;
  hidePos: THREE.Vector3;
  exitPos: THREE.Vector3;
  lookYaw: number;
  radius: number;
  /** Optional furniture footprint; when set, the trigger is "within radius of these bounds". */
  bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export interface ClueItem {
  id: string;
  name: string;
  area: string;
  lore: string;
  x: number;
  z: number;
  collected: boolean;
  mesh: THREE.Object3D;
}

export interface WeaponPickup {
  weaponId: WeaponId;
  x: number;
  z: number;
  collected: boolean;
  mesh: THREE.Object3D;
}

export interface ClinicBarrier {
  id: string;
  slotIndex: number;
  x: number;
  z: number;
  state: "upright" | "fallen" | "inactive";
  mesh: THREE.Group;
  collider: AABB;
  fallenTimer: number;
}

export interface MimicNpc {
  active: boolean;
  exposed: boolean;
  x: number;
  z: number;
  mesh: THREE.Group;
  talked: boolean;
}

export interface ClinicArmTrap {
  x: number;
  z: number;
  lingerTime: number;
  cooldown: number;
  lungeTimer: number;
  armMesh: THREE.Group;
}

export interface GameStats {
  elapsedSec: number;
  cluesFound: number;
  weaponsFound: number;
  barriersPushed: number;
  smileyHits: number;
  ending: "escape" | "confrontation" | "fall" | "ambush" | "eyes" | "caught";
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  dumbbell: {
    id: "dumbbell",
    slot: 1,
    name: "Iron Dumbbell",
    shortName: "Dumbbell",
    damage: 30,
    range: 14,
    cooldown: 0.9,
    stagger: 2.0,
    throwable: true,
    description: "Heavy bedroom dumbbell — throw it to stagger Smiley or expose mimics.",
  },
  lantern: {
    id: "lantern",
    slot: 2,
    name: "Salt Lantern",
    shortName: "Lantern",
    damage: 22,
    range: 6.2,
    cooldown: 1.0,
    stagger: 1.8,
    lightBoost: true,
    description: "Expands your light and releases a searing salt-flame burst.",
  },
  wrench: {
    id: "wrench",
    slot: 3,
    name: "Heavy Clinic Wrench",
    shortName: "Wrench",
    damage: 26,
    range: 2.9,
    cooldown: 0.65,
    stagger: 1.3,
    description: "Solid steel wrench from the clinic cart — fast, punishing melee strikes.",
  },
  ironbar: {
    id: "ironbar",
    slot: 4,
    name: "Warded Iron Bar",
    shortName: "Iron Bar",
    damage: 40,
    range: 3.3,
    cooldown: 0.85,
    stagger: 2.3,
    description: "Catacomb iron bar etched with ward sigils — strongest weapon against Smiley.",
  },
};
