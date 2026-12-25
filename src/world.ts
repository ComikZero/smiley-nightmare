import * as THREE from "three";
import { ProceduralTextures } from "./textures";
import {
  AABB,
  ClinicArmTrap,
  ClinicBarrier,
  ClueItem,
  FloorHole,
  HidingSpot,
  MimicNpc,
  QualityLevel,
  WeaponId,
  WeaponPickup,
} from "./types";

export interface BuiltWorld {
  colliders: AABB[];
  holes: FloorHole[];
  hidingSpots: HidingSpot[];
  clues: ClueItem[];
  weapons: WeaponPickup[];
  barriers: ClinicBarrier[];
  mimic: MimicNpc;
  clinicArm: ClinicArmTrap;
  swingPivot: THREE.Group;
  riftPos: THREE.Vector3;
  riftMesh: THREE.Mesh;
  riftLight: THREE.PointLight;
  areaLights: THREE.PointLight[];
  candleFlames: THREE.Mesh[];
  candleLights: THREE.PointLight[];
  holeAuras: THREE.Mesh[];
  updateVisuals: (time: number, dt: number, riftReady: boolean) => void;
  applyQuality: (q: QualityLevel) => void;
  getAreaName: (x: number, z: number) => string;
  pushBarrier: (barrier: ClinicBarrier) => void;
}

export function buildWorld(scene: THREE.Scene, tex: ProceduralTextures): BuiltWorld {
  const colliders: AABB[] = [];
  const holes: FloorHole[] = [];
  const hidingSpots: HidingSpot[] = [];
  const clues: ClueItem[] = [];
  const weapons: WeaponPickup[] = [];
  const barriers: ClinicBarrier[] = [];
  const areaLights: THREE.PointLight[] = [];
  const candleFlames: THREE.Mesh[] = [];
  const candleLights: THREE.PointLight[] = [];
  const holeAuras: THREE.Mesh[] = [];
  const lightBase: number[] = [];
  const barrierFall = new Map<ClinicBarrier, number>();

  const H = 3.8; // wall height
  const T = 0.45; // wall thickness

  const matWoodFloor = new THREE.MeshLambertMaterial({ map: tex.woodFloor });
  const matHouseWall = new THREE.MeshLambertMaterial({ map: tex.houseWall });
  const matAntiqueWall = new THREE.MeshLambertMaterial({ map: tex.antiqueWall });
  const matClinicWall = new THREE.MeshLambertMaterial({ map: tex.clinicWall });
  const matClinicFloor = new THREE.MeshLambertMaterial({ map: tex.clinicFloor });
  const matCatacomb = new THREE.MeshLambertMaterial({ map: tex.catacombBrick });
  const matCeiling = new THREE.MeshLambertMaterial({ color: 0x16141a });
  const matDarkWood = new THREE.MeshLambertMaterial({ color: 0x3a2518 });
  const matMetal = new THREE.MeshLambertMaterial({ color: 0x7b8794 });
  const matOrange = new THREE.MeshLambertMaterial({ map: tex.orangeStripe });

  const addFloor = (x1: number, x2: number, z1: number, z2: number, mat: THREE.Material) => {
    const w = x2 - x1;
    const d = z2 - z1;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set((x1 + x2) / 2, 0, (z1 + z2) / 2);
    scene.add(floor);

    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w, d), matCeiling);
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set((x1 + x2) / 2, H, (z1 + z2) / 2);
    scene.add(ceil);
  };

  const addWall = (x1: number, x2: number, z1: number, z2: number, mat: THREE.Material, height = H) => {
    const w = Math.abs(x2 - x1) || T;
    const d = Math.abs(z2 - z1) || T;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, height, d), mat);
    mesh.position.set((x1 + x2) / 2, height / 2, (z1 + z2) / 2);
    scene.add(mesh);
    colliders.push({
      minX: mesh.position.x - w / 2,
      maxX: mesh.position.x + w / 2,
      minZ: mesh.position.z - d / 2,
      maxZ: mesh.position.z + d / 2,
    });
    return mesh;
  };

  const addPropBox = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    collide = true
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    scene.add(m);
    if (collide) {
      colliders.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
      });
    }
    return m;
  };

  const addLight = (x: number, y: number, z: number, color: number, intensity: number, dist: number) => {
    const l = new THREE.PointLight(color, intensity, dist, 1.4);
    l.position.set(x, y, z);
    scene.add(l);
    areaLights.push(l);
    return l;
  };

  // =========================================================
  // 1. BROKEN-FLOOR PORTAL HALLWAY (Central Hub: x -4..4, z -18..18)
  // =========================================================
  addFloor(-4, 4, -18, 18, matWoodFloor);
  addWall(-4, 4, -18, -18, matHouseWall); // North end (behind Escape Rift)
  addWall(-4, 4, 18, 18, matHouseWall);   // South end

  // West wall segments (doorways to Antique Shop z=-11..-7.8 and House z=11..14.2)
  addWall(-4, -4, -18, -11, matHouseWall);
  addWall(-4, -4, -7.8, 11, matHouseWall);
  addWall(-4, -4, 14.2, 18, matHouseWall);

  // East wall segments (doorways to Catacombs z=-12..-8.8 and Clinic z=8..11.2)
  addWall(4, 4, -18, -12, matHouseWall);
  addWall(4, 4, -8.8, 8, matHouseWall);
  addWall(4, 4, 11.2, 18, matHouseWall);

  // Lethal Interdimensional Floor Holes with miniature world previews
  const holeSpecs: { id: string; name: string; x: number; z: number; theme: "snow" | "forest" | "city" | "beach"; t: THREE.Texture }[] = [
    { id: "hole-snow", name: "Snowy Peaks Rift Hole", x: -1.6, z: -10.5, theme: "snow", t: tex.portalSnow },
    { id: "hole-forest", name: "Forest River Rift Hole", x: 1.7, z: -3.5, theme: "forest", t: tex.portalForest },
    { id: "hole-city", name: "City Street Rift Hole", x: -1.5, z: 3.5, theme: "city", t: tex.portalCity },
    { id: "hole-beach", name: "Sunny Beach Rift Hole", x: 1.6, z: 10.5, theme: "beach", t: tex.portalBeach },
  ];

  for (const hs of holeSpecs) {
    const g = new THREE.Group();
    g.position.set(hs.x, 0.02, hs.z);

    // Jagged dark wood break rim
    const rim = new THREE.Mesh(
      new THREE.RingGeometry(1.18, 1.48, 10),
      new THREE.MeshLambertMaterial({ color: 0x1b120b, side: THREE.DoubleSide })
    );
    rim.rotation.x = -Math.PI / 2;
    g.add(rim);

    // Glowing portal world disc slightly recessed
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(1.22, 18),
      new THREE.MeshBasicMaterial({ map: hs.t })
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = -0.01;
    g.add(disc);

    // Subtle warning glow ring
    const glow = new THREE.Mesh(
      new THREE.RingGeometry(1.12, 1.24, 18),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.01;
    g.add(glow);

    // Shimmering / pulsing dark energy around the broken-floor portal hole
    const aura = new THREE.Mesh(
      new THREE.RingGeometry(1.46, 1.95, 24),
      new THREE.MeshBasicMaterial({
        color: 0x4c1d95,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    aura.rotation.x = -Math.PI / 2;
    aura.position.y = 0.015;
    g.add(aura);
    holeAuras.push(aura);
    const aura2 = new THREE.Mesh(
      new THREE.RingGeometry(1.0, 1.14, 24),
      new THREE.MeshBasicMaterial({
        color: 0x1e1b4b,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    aura2.rotation.x = -Math.PI / 2;
    aura2.position.y = 0.02;
    g.add(aura2);
    holeAuras.push(aura2);

    scene.add(g);
    holes.push({
      id: hs.id,
      name: hs.name,
      x: hs.x,
      z: hs.z,
      radius: 1.15,
      worldTheme: hs.theme,
      mesh: g,
    });
  }

  // Escape Rift at North End of Portal Hallway
  const riftPos = new THREE.Vector3(0, 1.6, -16.8);
  const riftMesh = new THREE.Mesh(
    new THREE.TorusGeometry(1.1, 0.14, 10, 24),
    new THREE.MeshBasicMaterial({ color: 0xef4444 })
  );
  riftMesh.position.copy(riftPos);
  scene.add(riftMesh);

  const riftCore = new THREE.Mesh(
    new THREE.CircleGeometry(0.96, 18),
    new THREE.MeshBasicMaterial({ color: 0x3b0764, transparent: true, opacity: 0.65, side: THREE.DoubleSide })
  );
  riftMesh.add(riftCore);

  const riftLight = addLight(0, 2.2, -16.2, 0xef4444, 1.8, 12);
  addLight(0, 3.2, 0, 0x9bb5d6, 1.1, 16);

  // =========================================================
  // 2. FAMILY HOUSE (Bedroom & Living Room: x -20..-4, z 4..20)
  // =========================================================
  addFloor(-20, -4, 4, 20, matWoodFloor);
  addWall(-20, -4, 4, 4, matHouseWall);
  addWall(-20, -4, 20, 20, matHouseWall);
  addWall(-20, -20, 4, 20, matHouseWall);
  // Divider between Bedroom (-20..-12) and Living Room (-12..-4) with doorway z=11..14.5
  addWall(-12, -12, 4, 11, matHouseWall);
  addWall(-12, -12, 14.5, 20, matHouseWall);

  addLight(-16.5, 2.9, 13, 0xffc680, 1.6, 13); // Warm bedroom lamp
  addLight(-8.0, 2.9, 12, 0xffb86c, 1.4, 13);  // Warm living room lamp

  // Bedroom Bed (Hiding spot under the bed!)
  // Mattress + frame raised on 4 legs so there is a real crawlspace underneath (y 0..0.48).
  const bedMat = new THREE.MeshLambertMaterial({ color: 0x6b2737 });
  addPropBox(-18.2, 0.665, 12.0, 2.3, 0.37, 1.8, bedMat, true); // mattress/frame: y 0.48..0.85
  const bedLegMat = new THREE.MeshLambertMaterial({ color: 0x3b2416 });
  for (const [lx, lz] of [
    [-19.22, 11.22],
    [-17.18, 11.22],
    [-19.22, 12.78],
    [-17.18, 12.78],
  ]) {
    addPropBox(lx, 0.24, lz, 0.12, 0.48, 0.12, bedLegMat, false);
  }
  // Dark underside so the crawlspace reads as shadow from outside.
  addPropBox(-18.2, 0.475, 12.0, 2.2, 0.02, 1.7, new THREE.MeshLambertMaterial({ color: 0x120a0c }), false);
  addPropBox(-19.2, 0.95, 12.0, 0.2, 1.3, 1.85, matDarkWood, false);
  hidingSpots.push({
    id: "hide-bed",
    label: "Under the Bed",
    x: -18.2,
    z: 12.0,
    hidePos: new THREE.Vector3(-18.2, 0.3, 12.0), // under the mattress, clear of legs
    exitPos: new THREE.Vector3(-16.3, 1.45, 12.0), // east side, outside the bed collider
    lookYaw: -Math.PI / 2, // look out east into the bedroom
    radius: 1.5, // distance from the bed footprint: any accessible side
    bounds: { minX: -19.35, maxX: -17.05, minZ: 11.1, maxZ: 12.9 },
  });

  // Bedroom Desk + Clue 1 (Torn Family Photo)
  addPropBox(-18.6, 0.42, 6.2, 1.4, 0.84, 1.6, matDarkWood, true);

  // Living Room Couch
  addPropBox(-6.2, 0.45, 16.8, 2.8, 0.9, 1.1, new THREE.MeshLambertMaterial({ color: 0x4b5563 }), true);

  // Mimic "Little Brother" NPC in Living Room
  const mimicGroup = new THREE.Group();
  mimicGroup.position.set(-8.5, 0, 8.2);
  const mBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.95, 0.35),
    new THREE.MeshLambertMaterial({ color: 0x2563eb })
  );
  mBody.position.y = 0.8;
  mimicGroup.add(mBody);
  const mHead = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.38, 0.38),
    new THREE.MeshLambertMaterial({ color: 0xe6c3a5 })
  );
  mHead.position.y = 1.48;
  mimicGroup.add(mHead);
  scene.add(mimicGroup);

  const mimic: MimicNpc = {
    active: true,
    exposed: false,
    x: -8.5,
    z: 8.2,
    mesh: mimicGroup,
    talked: false,
  };

  // =========================================================
  // 3. THE ANTIQUE SHOP (x -20..-4, z -18..-2)
  // =========================================================
  addFloor(-20, -4, -18, -2, matWoodFloor);
  addWall(-20, -4, -18, -18, matAntiqueWall);
  addWall(-20, -4, -2, -2, matAntiqueWall);
  addWall(-20, -20, -18, -2, matAntiqueWall);

  addLight(-12, 3.0, -10, 0xf5c07a, 1.4, 15);

  // Curio shelves & Grandfather Clock
  addPropBox(-18.6, 1.1, -13.5, 1.1, 2.2, 2.8, matDarkWood, true);
  addPropBox(-15.5, 0.45, -15.5, 2.6, 0.9, 1.0, matDarkWood, true);
  addPropBox(-6.0, 1.35, -16.4, 0.9, 2.7, 0.8, new THREE.MeshLambertMaterial({ color: 0x2c1a12 }), true);

  // Antique Cabinet Hiding Spot
  addPropBox(-18.6, 1.1, -5.0, 1.1, 2.2, 1.5, new THREE.MeshLambertMaterial({ color: 0x2e1a14 }), true);
  hidingSpots.push({
    id: "hide-cabinet",
    label: "Antique Cabinet",
    x: -18.6,
    z: -5.0,
    hidePos: new THREE.Vector3(-18.6, 1.15, -5.0),
    exitPos: new THREE.Vector3(-16.8, 1.45, -5.0),
    lookYaw: -Math.PI / 2,
    radius: 1.5,
    bounds: { minX: -19.15, maxX: -18.05, minZ: -5.75, maxZ: -4.25 },
  });

  // Indoor Swing Set (center of Antique Shop)
  const swingFrame = new THREE.Group();
  swingFrame.position.set(-12, 0, -10);
  const poleMat = new THREE.MeshLambertMaterial({ color: 0x52525b });
  const leftPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 6), poleMat);
  leftPole.position.set(-1.1, 1.6, 0);
  const rightPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 6), poleMat);
  rightPole.position.set(1.1, 1.6, 0);
  const topBar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6), poleMat);
  topBar.rotation.z = Math.PI / 2;
  topBar.position.set(0, 3.15, 0);
  swingFrame.add(leftPole, rightPole, topBar);

  const swingPivot = new THREE.Group();
  swingPivot.position.set(0, 3.15, 0);
  const ropeL = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 2.3, 4), matDarkWood);
  ropeL.position.set(-0.35, -1.15, 0);
  const ropeR = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 2.3, 4), matDarkWood);
  ropeR.position.set(0.35, -1.15, 0);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.08, 0.34), matDarkWood);
  seat.position.set(0, -2.3, 0);
  swingPivot.add(ropeL, ropeR, seat);
  swingFrame.add(swingPivot);
  scene.add(swingFrame);

  // =========================================================
  // 4. THE CLINIC WAITING ROOM & HALLWAY (x 4..24, z 2..18)
  // =========================================================
  addFloor(4, 24, 2, 18, matClinicFloor);
  addWall(4, 24, 2, 2, matClinicWall);
  addWall(4, 24, 18, 18, matClinicWall);
  addWall(24, 24, 2, 18, matClinicWall);

  addLight(10, 3.3, 9.5, 0xcdf5e5, 1.5, 16);
  addLight(19.5, 3.3, 9.5, 0xcdf5e5, 1.4, 16);

  // Waiting Chairs
  for (let i = 0; i < 4; i++) {
    addPropBox(7.2 + i * 1.15, 0.4, 3.5, 0.75, 0.8, 0.75, new THREE.MeshLambertMaterial({ color: 0x3b6e5c }), true);
  }
  // Medical cart & Reception counter
  addPropBox(21.5, 0.42, 5.0, 1.2, 0.84, 0.8, matMetal, true);
  addPropBox(21.5, 0.48, 14.8, 2.4, 0.96, 1.1, matClinicWall, true);

  // Dark Clinic Doorway + Furry Arm Lunge Trap (south wall x=12, z=17.5)
  const darkDoor = new THREE.Mesh(
    new THREE.BoxGeometry(1.6, 2.7, 0.2),
    new THREE.MeshBasicMaterial({ color: 0x030305 })
  );
  darkDoor.position.set(12, 1.35, 17.7);
  scene.add(darkDoor);

  const armGroup = new THREE.Group();
  armGroup.position.set(12, 1.4, 17.6);
  const armMat = new THREE.MeshLambertMaterial({ color: 0x1b1518 });
  const armLimb = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 2.6), armMat);
  armLimb.position.z = -1.2;
  const claw = new THREE.Mesh(
    new THREE.ConeGeometry(0.2, 0.5, 5),
    new THREE.MeshLambertMaterial({ color: 0xd9d2c5 })
  );
  claw.rotation.x = -Math.PI / 2;
  claw.position.z = -2.6;
  armGroup.add(armLimb, claw);
  armGroup.visible = false;
  scene.add(armGroup);

  const clinicArm: ClinicArmTrap = {
    x: 12,
    z: 16.0,
    lingerTime: 0,
    cooldown: 0,
    lungeTimer: 0,
    armMesh: armGroup,
  };

  // Shifting Orange Safety Barriers (Com's Clinic Barrier Loop!)
  const barrierSlots = [
    { x: 10.8, z: 9.6, initial: "upright" as const },
    { x: 14.6, z: 9.6, initial: "upright" as const },
    { x: 18.4, z: 9.6, initial: "upright" as const },
    { x: 21.4, z: 9.6, initial: "inactive" as const },
  ];

  const makeBarrierMesh = () => {
    const g = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.55, 2.1), matOrange);
    board.position.y = 0.85;
    const leg1 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.9, 0.14), matMetal);
    leg1.position.set(0, 0.45, -0.85);
    const leg2 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.9, 0.14), matMetal);
    leg2.position.set(0, 0.45, 0.85);
    g.add(board, leg1, leg2);
    return g;
  };

  barrierSlots.forEach((slot, idx) => {
    const bm = makeBarrierMesh();
    bm.position.set(slot.x, 0, slot.z);
    bm.visible = slot.initial !== "inactive";
    scene.add(bm);

    const collider: AABB = {
      minX: slot.x - 0.35,
      maxX: slot.x + 0.35,
      minZ: slot.z - 1.15,
      maxZ: slot.z + 1.15,
      tag: "barrier",
    };
    if (slot.initial === "upright") colliders.push(collider);

    barriers.push({
      id: `clinic-barrier-${idx}`,
      slotIndex: idx,
      x: slot.x,
      z: slot.z,
      state: slot.initial,
      mesh: bm,
      collider,
      fallenTimer: 0,
    });
  });

  const pushBarrier = (b: ClinicBarrier) => {
    if (b.state !== "upright") return;
    b.state = "fallen";
    b.fallenTimer = 8.0;
    // Animated knock-over: updateVisuals tips it over with a bounce.
    barrierFall.set(b, 0);
    b.mesh.rotation.z = 0;
    b.mesh.position.y = 0;
    // Remove player collider so you can run past while Smiley trips on it
    const idx = colliders.indexOf(b.collider);
    if (idx !== -1) colliders.splice(idx, 1);

    // Warp another barrier into place further down the corridor!
    const inactive = barriers.find((other) => other.state === "inactive");
    if (inactive) {
      inactive.state = "upright";
      inactive.mesh.visible = true;
      inactive.mesh.rotation.set(0, 0, 0);
      inactive.mesh.position.set(inactive.x, 0, inactive.z);
      if (!colliders.includes(inactive.collider)) colliders.push(inactive.collider);
    }
  };

  // =========================================================
  // 5. THE CANDLELIT CATACOMBS (x 4..22, z -18..-2)
  // =========================================================
  addFloor(4, 22, -18, -2, matCatacomb);
  addWall(4, 22, -18, -18, matCatacomb);
  addWall(4, 22, -2, -2, matCatacomb);
  addWall(22, 22, -18, -2, matCatacomb);

  addLight(10.5, 2.7, -10, 0xff9b42, 1.4, 14);
  addLight(18.5, 2.7, -12, 0xff8c32, 1.4, 14);

  // Brick Pillars with flickering candles
  const pillarCoords = [
    [9.5, -6.5],
    [9.5, -13.5],
    [15.5, -6.5],
    [15.5, -13.5],
  ];
  for (const [px, pz] of pillarCoords) {
    addPropBox(px, H / 2, pz, 1.2, H, 1.2, matCatacomb, true);
    const candle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.07, 0.35, 6),
      new THREE.MeshLambertMaterial({ color: 0xf5ecd8 })
    );
    candle.position.set(px - 0.72, 0.18, pz);
    scene.add(candle);
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.055, 0.16, 5),
      new THREE.MeshBasicMaterial({ color: 0xffb703 })
    );
    flame.position.set(px - 0.72, 0.43, pz);
    scene.add(flame);
    candleFlames.push(flame);
    const cl = new THREE.PointLight(0xffa040, 0.55, 4.5, 1.6);
    cl.position.set(px - 0.72, 0.55, pz);
    scene.add(cl);
    candleLights.push(cl);
  }

  // Collapsed Brick Crawlspace Hiding Spot
  addPropBox(20.6, 0.9, -5.5, 1.6, 1.8, 2.1, matCatacomb, true);
  hidingSpots.push({
    id: "hide-catacomb",
    label: "Collapsed Brick Crawlspace",
    x: 20.6,
    z: -5.5,
    hidePos: new THREE.Vector3(20.6, 0.55, -5.5),
    exitPos: new THREE.Vector3(18.6, 1.45, -5.5),
    lookYaw: Math.PI / 2,
    radius: 1.5,
    bounds: { minX: 19.8, maxX: 21.4, minZ: -6.55, maxZ: -4.45 },
  });

  // Stone Altar for Clue 4
  addPropBox(19.8, 0.45, -15.5, 1.6, 0.9, 1.2, matCatacomb, true);

  // =========================================================
  // CLUES (4 total)
  // =========================================================
  const makeClueMesh = (x: number, y: number, z: number, color: number) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const orb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24, 0),
      new THREE.MeshBasicMaterial({ color })
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.36, 14),
      new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide })
    );
    ring.rotation.x = Math.PI / 2;
    g.add(orb, ring);
    scene.add(g);
    return g;
  };

  clues.push(
    {
      id: "clue-photo",
      name: "Torn Family Photo",
      area: "Family House",
      lore: "The back reads: 'He only wears faces you trust. Never look him in the eyes.'",
      x: -18.2,
      z: 6.2,
      collected: false,
      mesh: makeClueMesh(-18.2, 1.15, 6.2, 0xfde047),
    },
    {
      id: "clue-watch",
      name: "Grandma's Watch",
      area: "Antique Shop",
      lore: "Stopped at 3:17 AM—the exact minute the floor cracked open into other worlds.",
      x: -17.6,
      z: -13.5,
      collected: false,
      mesh: makeClueMesh(-17.6, 1.25, -13.5, 0xfbbf24),
    },
    {
      id: "clue-chart",
      name: "Clinic Chart",
      area: "Clinic Hallway",
      lore: "'Patient reports shifting orange barriers that loop back whenever he runs.'",
      x: 21.2,
      z: 14.5,
      collected: false,
      mesh: makeClueMesh(21.2, 1.25, 14.5, 0x34d399),
    },
    {
      id: "clue-sigil",
      name: "Catacomb Sigil",
      area: "Candlelit Catacombs",
      lore: "With all four anchors, the north Hallway Rift will hold steady long enough to escape.",
      x: 19.6,
      z: -15.5,
      collected: false,
      mesh: makeClueMesh(19.6, 1.22, -15.5, 0x60a5fa),
    }
  );

  // =========================================================
  // IMPROVISED WEAPONS (4 total)
  // =========================================================
  const makeWeaponPickup = (weaponId: WeaponId, x: number, y: number, z: number, color: number) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    if (weaponId === "dumbbell") {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.45, 6), matMetal);
      bar.rotation.z = Math.PI / 2;
      const w1 = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.12, 8), new THREE.MeshLambertMaterial({ color }));
      w1.rotation.z = Math.PI / 2;
      w1.position.x = -0.2;
      const w2 = w1.clone();
      w2.position.x = 0.2;
      g.add(bar, w1, w2);
    } else if (weaponId === "lantern") {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.36, 8), new THREE.MeshBasicMaterial({ color }));
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.14, 8), matMetal);
      cap.position.y = 0.24;
      g.add(body, cap);
    } else {
      const shaft = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 0.85),
        new THREE.MeshLambertMaterial({ color })
      );
      g.add(shaft);
    }
    scene.add(g);
    weapons.push({ weaponId, x, z, collected: false, mesh: g });
  };

  makeWeaponPickup("dumbbell", -15.2, 0.35, 10.5, 0x334155);
  makeWeaponPickup("lantern", -15.5, 1.15, -15.3, 0xfef08a);
  makeWeaponPickup("wrench", 21.4, 1.05, 5.0, 0x94a3b8);
  makeWeaponPickup("ironbar", 13.5, 0.65, -14.2, 0x60a5fa);

  // =========================================================
  // VISUALS, QUALITY & AREA NAMES
  // =========================================================
  const applyQuality = (q: QualityLevel) => {
    areaLights.forEach((l, i) => {
      if (q === "low") {
        // Keep key lights on, dim/disable extras for max Android FPS
        l.visible = i === 0 || i === 2 || i === 4 || i === 5 || i === 7;
      } else {
        l.visible = true;
      }
    });
  };

  const updateVisuals = (time: number, dt: number, riftReady: boolean) => {
    // Gentle eerie pendulum motion on the antique shop indoor swing (slight drift + wobble)
    swingPivot.rotation.x = Math.sin(time * 1.25) * 0.3 + Math.sin(time * 0.31) * 0.05;
    swingPivot.rotation.z = Math.sin(time * 0.47) * 0.035;

    // Flickering overhead lights (fluorescent buzz in the clinic, unsteady lamps elsewhere)
    areaLights.forEach((l, i) => {
      if (lightBase[i] === undefined) lightBase[i] = l.intensity;
      const base = lightBase[i];
      const n =
        Math.sin(time * 13.1 + i * 1.7) * 0.5 +
        Math.sin(time * 27.7 + i * 3.1) * 0.3 +
        Math.sin(time * 3.3 + i) * 0.2;
      let f = 0.9 + n * 0.1;
      // Occasional fluorescent dropout
      const drop = Math.sin(time * 1.9 + i * 2.3) * Math.sin(time * 7.1 + i);
      if (drop > 0.86) f *= 0.35 + 0.3 * Math.abs(Math.sin(time * 60));
      l.intensity = base * f;
    });

    // Portal holes: pulsing dark energy
    holeAuras.forEach((a, i) => {
      const ph = time * 1.6 + i * 0.9;
      const pulse = 0.5 + 0.5 * Math.sin(ph);
      const m = a.material as THREE.MeshBasicMaterial;
      m.opacity = 0.18 + pulse * 0.38;
      const sc = 1 + Math.sin(ph * 0.7) * 0.06 + pulse * 0.04;
      a.scale.set(sc, sc, 1);
      a.rotation.z = time * (i % 2 === 0 ? 0.35 : -0.5);
    });

    // Animated barrier knock-over fall
    for (const b of barriers) {
      const t = barrierFall.get(b);
      if (t === undefined) continue;
      if (b.state !== "fallen") {
        barrierFall.delete(b);
        continue;
      }
      const nt = Math.min(1, t + dt / 0.55);
      barrierFall.set(b, nt);
      // ease-in tip, then small bounce settle
      const e = nt * nt;
      let ang = e * (Math.PI / 2 - 0.08);
      if (nt > 0.75) {
        const b2 = (nt - 0.75) / 0.25;
        ang += Math.sin(b2 * Math.PI) * 0.07;
      }
      b.mesh.rotation.z = ang;
      b.mesh.position.y = 0.18 * e + (nt > 0.75 ? Math.sin(((nt - 0.75) / 0.25) * Math.PI) * 0.05 : 0);
      if (nt >= 1) {
        b.mesh.rotation.z = Math.PI / 2 - 0.08;
        b.mesh.position.y = 0.18;
        barrierFall.delete(b);
      }
    }

    // Spin floating clues & weapon pickups
    for (const c of clues) {
      if (!c.collected) {
        c.mesh.rotation.y = time * 1.8;
        c.mesh.position.y = 1.18 + Math.sin(time * 2.5) * 0.08;
      }
    }
    for (const w of weapons) {
      if (!w.collected) {
        w.mesh.rotation.y = time * 1.5;
      }
    }

    // Softly flickering catacomb candle flames + warm point-light flicker
    candleFlames.forEach((f, idx) => {
      const fl = Math.sin(time * 11 + idx * 2.3) * 0.6 + Math.sin(time * 23.3 + idx * 1.1) * 0.4;
      const s = 0.9 + fl * 0.16;
      f.scale.set(1 + fl * 0.06, s, 1 + fl * 0.06);
      f.rotation.z = Math.sin(time * 5.3 + idx) * 0.12;
      f.position.x = (f.userData.baseX ??= f.position.x) + Math.sin(time * 7.7 + idx * 1.9) * 0.008;
      const cl = candleLights[idx];
      if (cl) cl.intensity = 0.55 * (0.78 + fl * 0.22) * (Math.sin(time * 31 + idx * 4) > 0.93 ? 0.6 : 1);
    });

    // Escape Rift pulse
    riftMesh.rotation.z = time * (riftReady ? 1.8 : 0.5);
    const mat = riftMesh.material as THREE.MeshBasicMaterial;
    mat.color.setHex(riftReady ? 0x38bdf8 : 0xef4444);
    riftLight.color.setHex(riftReady ? 0x38bdf8 : 0xef4444);

    // Fallen clinic barriers recycle back to inactive after 8s so the nightmare loop continues
    for (const b of barriers) {
      if (b.state === "fallen") {
        b.fallenTimer -= dt;
        if (b.fallenTimer <= 0) {
          b.state = "inactive";
          b.mesh.visible = false;
        }
      }
    }
  };

  const getAreaName = (x: number, z: number): string => {
    if (x >= -4 && x <= 4) return "BROKEN-FLOOR PORTAL HALLWAY";
    if (x < -4 && z >= 4) return x < -12 ? "FAMILY HOUSE — BEDROOM" : "FAMILY HOUSE — LIVING ROOM";
    if (x < -4 && z < 0) return "THE ANTIQUE SHOP";
    if (x > 4 && z >= 2) return "THE CLINIC HALLWAY";
    if (x > 4 && z < 0) return "THE CANDLELIT CATACOMBS";
    return "NIGHTMARE DIMENSION";
  };

  return {
    colliders,
    holes,
    hidingSpots,
    clues,
    weapons,
    barriers,
    mimic,
    clinicArm,
    swingPivot,
    candleLights,
    holeAuras,
    riftPos,
    riftMesh,
    riftLight,
    areaLights,
    candleFlames,
    updateVisuals,
    applyQuality,
    getAreaName,
    pushBarrier,
  };
}
