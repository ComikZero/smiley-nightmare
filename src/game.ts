import * as THREE from "three";
import { SoundEngine, type VoiceLine } from "./audio";
import { HudManager } from "./hud";
import { InputManager } from "./input";
import { SmileyEntity } from "./smiley";
import { createProceduralTextures, ProceduralTextures } from "./textures";
import {
  GameStats,
  HidingSpot,
  QualityLevel,
  WEAPONS,
  WeaponId,
} from "./types";
import { buildWorld, BuiltWorld } from "./world";
import { isTvDevice, readMenuPad, type MenuPadState } from "./tv";

interface ThrownDumbbell {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  landed: boolean;
  life: number;
}

export class SmileyGame {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private playerLight: THREE.PointLight;
  private weaponGroup: THREE.Group;

  private textures: ProceduralTextures;
  private world: BuiltWorld;
  private smiley: SmileyEntity;
  private input: InputManager;
  private audio: SoundEngine;
  private hud: HudManager;

  private quality: QualityLevel;
  private isTv = false;
  private menuPadPrev: MenuPadState | null = null;
  private pauseChoice = 0; // 0 = Resume, 1 = Restart
  private controllerInUse = false;
  private mode: "title" | "playing" | "paused" | "falling" | "ended" = "title";
  private clock = new THREE.Clock();
  private totalTime = 0;
  private elapsedRun = 0;

  // Player state
  private playerPos = new THREE.Vector3(-16.5, 1.45, 15.5);
  private yaw = -Math.PI * 0.35;
  private pitch = 0;
  private hp = 100;
  private stamina = 100;
  private bobPhase = 0;

  // Inventory & combat
  private ownedWeapons: WeaponId[] = [];
  private equippedWeapon: WeaponId | null = null;
  private attackCooldown = 0;
  private swingAnim = 0;
  private thrownDumbbell: ThrownDumbbell | null = null;

  // Stealth & ambush states
  private activeHidingSpot: HidingSpot | null = null;
  private spottedAmbushTimer = 0;
  private lastSmileyCanSee = false;

  // "Don't Open Your Eyes" event
  private eyesEventCooldown = 26;
  private eyesEventPhase: "idle" | "warning" | "hold" = "idle";
  private eyesEventTimer = 0;

  // Lethal fall state
  private fallTimer = 0;

  // Stats
  private barriersPushed = 0;
  private smileyHits = 0;

  // Animation state
  private camY = 1.45; // smoothed eye height (crouch/duck under beds & hiding spots)
  private shakeAmp = 0;
  private shakeTime = 0;
  private camPunch = 0;
  private equipAnim = 1; // 0 = dropped out of view, 1 = raised
  private throwAnim = 0;
  private hitStop = 0;
  private swingHitChecked = false;
  private lastStepIndex = 0;
  private wasCloseEyes = false;
  private wasCanSee = false;
  private hideTauntTimer = 3.5;
  private eyesVoiceSpoken = false;
  private voiceSubtitleTimer = 0;
  // Com's voice-line direction state
  private prevSmileyState: string = "patrol";
  private closeChaseMemory = 0; // seconds since Smiley was chasing within ~7 m
  private chaseChuckleTimer = 2.4;
  private spotVoiceCooldown = 0;
  private hitVoiceCooldown = 0;
  private escapeVoiceCooldown = 0;
  private eyesVoiceCooldown = 0;
  private pendingLine: { line: VoiceLine; reason: string; ttl: number; force: boolean } | null = null;
  private hidingBlend = 0;
  public voiceEvents: { reason: string; take: number; t: number }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const isMobile =
      window.matchMedia?.("(pointer: coarse)").matches ||
      "ontouchstart" in window ||
      navigator.maxTouchPoints > 0;
    this.quality = isMobile ? "low" : "medium";
    this.isTv = isTvDevice();
    if (this.isTv) {
      this.quality = "medium";
      document.body.classList.add("tv-device");
    }

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: !isMobile,
        powerPreference: isMobile ? "low-power" : "high-performance",
      });
    } catch {
      document.getElementById("webgl-error")?.classList.remove("hidden");
      throw new Error("WebGL unavailable");
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050508);
    this.scene.fog = new THREE.FogExp2(0x050508, 0.068);

    this.camera = new THREE.PerspectiveCamera(
      72,
      window.innerWidth / window.innerHeight,
      0.08,
      55
    );
    this.scene.add(this.camera);

    // Ambient + Player Flashlight/Lantern
    const hemi = new THREE.HemisphereLight(0x8899bb, 0x1a1518, 0.45);
    this.scene.add(hemi);

    this.playerLight = new THREE.PointLight(0xfff0d4, 1.55, 11.5, 1.4);
    this.playerLight.position.set(0, -0.1, 0);
    this.camera.add(this.playerLight);

    // First-person weapon viewmodel (right hand + held weapon)
    this.weaponGroup = new THREE.Group();
    this.weaponGroup.position.set(0.36, -0.32, -0.58);
    this.camera.add(this.weaponGroup);

    this.textures = createProceduralTextures();
    this.world = buildWorld(this.scene, this.textures);
    this.smiley = new SmileyEntity(this.scene, this.textures.smileyFace);
    this.input = new InputManager(canvas);
    this.audio = new SoundEngine();
    this.hud = new HudManager(this.textures.smileyDataUrl);
    this.audio.onVoiceStart = (info) => {
      const lines: Record<string, string> = {
        "open-your-eyes": '"Open... open your eyes."',
        "where-are-you": '"Where are you?"',
        "i-see-you": '"I see you."',
        "little-brother": '"I\'m your little brother."',
        "almost-got-you": '"I almost got you."',
      };
      this.hud.showVoiceSubtitle(lines[info.line] ?? null);
      this.voiceSubtitleTimer = 3.6;
      this.voiceEvents.push({ reason: info.reason, take: info.take, t: this.totalTime });
    };

    this.hud.onSelectWeapon = (id) => this.equipWeapon(id);

    this.applyQuality(this.quality);
    this.bindUi();
    this.bindAudioUnlock();
    this.bindMenuKeyboard();
    this.bindPromptTap();
    (window as unknown as { __smileyDebug?: unknown }).__smileyDebug = this;
    this.bindControllerTouchRestore();
    this.onResize();
    window.addEventListener("resize", () => this.onResize());

    this.resetRun();
    this.hud.showTitle();
    this.pauseChoice = 0;
    this.setMenuFocus(0);
    this.loop();
  }

  private bindUi(): void {
    document.getElementById("btn-start")?.addEventListener("click", () => {
      this.audio.unlock();
      this.startRun();
    });

    document.getElementById("btn-resume")?.addEventListener("click", () => {
      this.setPaused(false);
    });

    document.getElementById("btn-restart-pause")?.addEventListener("click", () => {
      this.resetRun();
      this.startRun();
    });

    document.getElementById("btn-restart")?.addEventListener("click", () => {
      this.resetRun();
      this.startRun();
    });

    document.getElementById("btn-pause")?.addEventListener("click", () => {
      if (this.mode === "playing") this.setPaused(true);
      else if (this.mode === "paused") this.setPaused(false);
    });

    document.getElementById("btn-mute")?.addEventListener("click", () => {
      const muted = this.audio.toggleMute();
      const btn = document.getElementById("btn-mute");
      if (btn) btn.textContent = muted ? "MUTED" : "SFX";
    });

    document.getElementById("btn-touch-toggle")?.addEventListener("click", () => {
      this.input.toggleTouch();
    });

    document.querySelectorAll<HTMLButtonElement>(".q-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const q = btn.dataset.q as QualityLevel;
        if (q) this.applyQuality(q);
      });
    });

    const sens = document.getElementById("sens-slider") as HTMLInputElement | null;
    sens?.addEventListener("input", () => {
      this.input.sensitivity = parseFloat(sens.value) || 1.0;
    });
  }

  /** iOS Safari only starts/resumes Web Audio inside a user gesture. */
  private bindAudioUnlock(): void {
    const unlock = () => this.audio.unlock();
    const opts: AddEventListenerOptions = { passive: true };
    window.addEventListener("touchstart", unlock, opts);
    window.addEventListener("touchend", unlock, opts);
    window.addEventListener("pointerdown", unlock, opts);
    window.addEventListener("click", unlock, opts);
    window.addEventListener("keydown", unlock, opts);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.audio.unlock();
    });
  }

  private applyQuality(q: QualityLevel): void {
    this.quality = q;
    const dpr = window.devicePixelRatio || 1;
    let cap = q === "low" ? 1.0 : q === "medium" ? 1.25 : 1.5;
    const isTouch =
      window.matchMedia?.("(pointer: coarse)").matches ||
      "ontouchstart" in window ||
      navigator.maxTouchPoints > 0;
    // Older iPhones (6s/7/8/SE/X) have DPR 2-3; keep GPU memory and fill-rate low.
    if (isTouch) cap = Math.min(cap, 1.5);
    this.renderer.setPixelRatio(Math.min(dpr, cap));
    this.world.applyQuality(q);
    this.hud.setQualityButtons(q);
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private resetRun(): void {
    this.elapsedRun = 0;
    this.hp = 100;
    this.stamina = 100;
    this.playerPos.set(-16.5, 1.45, 15.5);
    this.yaw = -Math.PI * 0.35;
    this.pitch = 0;
    this.ownedWeapons = [];
    this.equippedWeapon = null;
    this.attackCooldown = 0;
    this.swingAnim = 0;
    this.activeHidingSpot = null;
    this.spottedAmbushTimer = 0;
    this.eyesEventCooldown = 25;
    this.eyesEventPhase = "idle";
    this.eyesEventTimer = 0;
    this.fallTimer = 0;
    this.barriersPushed = 0;
    this.smileyHits = 0;
    this.camY = 1.45;
    this.shakeAmp = 0;
    this.equipAnim = 1;
    this.throwAnim = 0;
    this.hitStop = 0;
    this.hideTauntTimer = 3.5;
    this.eyesVoiceSpoken = false;
    this.wasCanSee = false;
    this.prevSmileyState = "patrol";
    this.closeChaseMemory = 0;
    this.chaseChuckleTimer = 2.4;
    this.spotVoiceCooldown = 0;
    this.hitVoiceCooldown = 0;
    this.escapeVoiceCooldown = 0;
    this.eyesVoiceCooldown = 0;
    this.pendingLine = null;
    this.audio.stopVoice();
    this.hud.showVoiceSubtitle(null);

    if (this.thrownDumbbell) {
      this.scene.remove(this.thrownDumbbell.mesh);
      this.thrownDumbbell = null;
    }

    for (const c of this.world.clues) {
      c.collected = false;
      c.mesh.visible = true;
    }
    for (const w of this.world.weapons) {
      w.collected = false;
      w.mesh.visible = true;
    }
    this.world.mimic.active = true;
    this.world.mimic.exposed = false;
    this.world.mimic.talked = false;
    this.world.mimic.mesh.visible = true;

    this.world.barriers.forEach((b, idx) => {
      const upright = idx < 3;
      b.state = upright ? "upright" : "inactive";
      b.mesh.visible = upright;
      b.mesh.rotation.set(0, 0, 0);
      b.mesh.position.set(b.x, 0, b.z);
      const hasCol = this.world.colliders.includes(b.collider);
      if (upright && !hasCol) this.world.colliders.push(b.collider);
      if (!upright && hasCol) {
        this.world.colliders.splice(this.world.colliders.indexOf(b.collider), 1);
      }
    });

    this.smiley.reset();
    this.rebuildWeaponModel();
    this.hud.renderClues(0, this.world.clues.length);
    this.hud.renderWeapons([], null);
    this.hud.setHiding(false);
    this.hud.setEyesClosed(false);
    this.hud.setWhisper(null);
    this.hud.setPrompt(null);
  }

  private startRun(): void {
    this.mode = "playing";
    this.input.active = true;
    this.input.syncTouchVisibility();
    this.hud.showPlaying();
    this.clearMenuFocus();
    this.input.requestPointerLock();
    this.hud.toast("Find 4 Clues to stabilize the north Hallway Rift—or fight Smiley.");
  }

  private setPaused(paused: boolean): void {
    if (this.mode !== "playing" && this.mode !== "paused") return;
    this.mode = paused ? "paused" : "playing";
    this.input.active = !paused;
    this.input.syncTouchVisibility();
    this.hud.showPause(paused);
    if (paused) {
      this.pauseChoice = 0;
      this.menuPadPrev = readMenuPad();
      this.setMenuFocus(0);
    } else {
      this.clearMenuFocus();
      this.input.clearQueuedPause();
    }
    if (paused) this.input.exitPointerLock();
    else this.input.requestPointerLock();
  }

  private endRun(ending: GameStats["ending"]): void {
    this.mode = "ended";
    this.input.active = false;
    this.input.syncTouchVisibility();
    this.input.exitPointerLock();
    const cluesFound = this.world.clues.filter((c) => c.collected).length;
    this.pauseChoice = 0;
    this.menuPadPrev = readMenuPad();
    window.setTimeout(() => this.setMenuFocus(0), 0);
    this.hud.showEnding({
      elapsedSec: this.elapsedRun,
      cluesFound,
      weaponsFound: this.ownedWeapons.length,
      barriersPushed: this.barriersPushed,
      smileyHits: this.smileyHits,
      ending,
    });
  }

  private equipWeapon(id: WeaponId): void {
    if (!this.ownedWeapons.includes(id)) return;
    if (this.equippedWeapon !== id && this.equippedWeapon !== null) this.audio.playWeaponSwitch();
    if (this.equippedWeapon !== id) this.equipAnim = 0; // drop-and-raise transition
    this.equippedWeapon = id;
    this.hud.renderWeapons(this.ownedWeapons, this.equippedWeapon);
    this.rebuildWeaponModel();

    if (id === "lantern") {
      this.playerLight.color.setHex(0xffe599);
      this.playerLight.intensity = 2.4;
      this.playerLight.distance = 17.5;
    } else {
      this.playerLight.color.setHex(0xfff0d4);
      this.playerLight.intensity = 1.55;
      this.playerLight.distance = 11.5;
    }
  }

  /** First-person right hand + forearm (always visible in the bottom-right of the view). */
  private buildHand(): THREE.Group {
    const hand = new THREE.Group();
    const skin = new THREE.MeshLambertMaterial({ color: 0xc9a084 });
    const sleeve = new THREE.MeshLambertMaterial({ color: 0x2b3446 });
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.13), skin);
    const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.075, 0.07), skin);
    fingers.position.set(0, 0.012, -0.09);
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.045, 0.08), skin);
    thumb.position.set(-0.065, 0.015, -0.03);
    thumb.rotation.y = 0.5;
    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.09, 0.42), sleeve);
    forearm.position.set(0.02, -0.03, 0.26);
    forearm.rotation.x = -0.12;
    hand.add(palm, fingers, thumb, forearm);
    hand.rotation.set(0.15, -0.25, 0.1);
    return hand;
  }

  private rebuildWeaponModel(): void {
    while (this.weaponGroup.children.length > 0) {
      this.weaponGroup.remove(this.weaponGroup.children[0]);
    }
    this.weaponGroup.add(this.buildHand());
    if (!this.equippedWeapon) return;

    const metal = new THREE.MeshLambertMaterial({ color: 0x8b95a5 });
    if (this.equippedWeapon === "dumbbell") {
      if (this.thrownDumbbell) return;
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 6), metal);
      bar.rotation.z = Math.PI / 2;
      const w1 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.085, 0.085, 0.08, 8),
        new THREE.MeshLambertMaterial({ color: 0x2a3342 })
      );
      w1.rotation.z = Math.PI / 2;
      w1.position.x = -0.14;
      const w2 = w1.clone();
      w2.position.x = 0.14;
      bar.position.y = 0.02;
      this.weaponGroup.add(bar, w1, w2);
    } else if (this.equippedWeapon === "lantern") {
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.1, 0.24, 8),
        new THREE.MeshBasicMaterial({ color: 0xfef08a })
      );
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.1, 8), metal);
      cap.position.y = 0.16;
      this.weaponGroup.add(body, cap);
    } else if (this.equippedWeapon === "wrench") {
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.55), metal);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.12), metal);
      head.position.z = -0.28;
      this.weaponGroup.add(shaft, head);
    } else if (this.equippedWeapon === "ironbar") {
      const bar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.03, 0.03, 0.72, 6),
        new THREE.MeshLambertMaterial({ color: 0x60a5fa })
      );
      bar.rotation.x = Math.PI / 3.2;
      bar.rotation.z = -0.3;
      bar.scale.set(1, 0.8, 1);
      bar.position.set(-0.03, 0.1, -0.1);
      this.weaponGroup.add(bar);
    }
  }

  private damagePlayer(amount: number, cause: "caught" | "ambush" | "eyes"): void {
    this.hp = Math.max(0, this.hp - amount);
    // Survived his lunge: he almost got you.
    if (cause === "caught" && this.hp > 0) this.speakEscape("survived-smiley-lunge");
    this.hud.flashDamage();
    this.audio.playThud(true);
    this.addShake(cause === "ambush" ? 0.16 : 0.09);
    if (this.hp <= 0) {
      this.endRun(cause);
    }
  }

  private exposeMimic(): void {
    if (!this.world.mimic.active || this.world.mimic.exposed) return;
    this.world.mimic.exposed = true;
    this.world.mimic.active = false;
    this.world.mimic.mesh.visible = false;
    this.smiley.pos.set(this.world.mimic.x, 0, this.world.mimic.z);
    this.smiley.takeDamage(20, 1.8, this.playerPos);
    this.smileyHits++;
    this.audio.playAmbushScreech();
    this.hud.toast("The 'little brother' splits into SMILEY! He's staggered—RUN!", true);
  }

  private performAttack(): void {
    if (!this.equippedWeapon || this.attackCooldown > 0 || this.activeHidingSpot) return;
    const def = WEAPONS[this.equippedWeapon];

    if (def.throwable) {
      if (this.thrownDumbbell) {
        this.hud.toast("Pick up your thrown dumbbell or wait for it to return.");
        return;
      }
      this.attackCooldown = def.cooldown;
      this.audio.playThrow();
      this.throwAnim = 1;

      const g = new THREE.Group();
      const metal = new THREE.MeshLambertMaterial({ color: 0x475569 });
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.4, 6), metal);
      bar.rotation.z = Math.PI / 2;
      const w1 = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.1, 8), metal);
      w1.rotation.z = Math.PI / 2;
      w1.position.x = -0.17;
      const w2 = w1.clone();
      w2.position.x = 0.17;
      g.add(bar, w1, w2);

      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      const startPos = this.playerPos.clone().addScaledVector(forward, 0.65);
      startPos.y -= 0.1;
      g.position.copy(startPos);
      this.scene.add(g);

      const vel = forward.multiplyScalar(14.5);
      vel.y += 2.6;

      this.thrownDumbbell = {
        mesh: g,
        pos: startPos,
        vel,
        landed: false,
        life: 6.5,
      };
      this.rebuildWeaponModel();
      return;
    }

    this.attackCooldown = def.cooldown;
    this.swingAnim = 1.0;
    this.swingHitChecked = false;
    this.audio.playSwing();

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    forward.y = 0;
    forward.normalize();

    if (this.world.mimic.active) {
      const md = Math.hypot(this.world.mimic.x - this.playerPos.x, this.world.mimic.z - this.playerPos.z);
      if (md <= def.range) {
        this.exposeMimic();
        return;
      }
    }

    const sdx = this.smiley.pos.x - this.playerPos.x;
    const sdz = this.smiley.pos.z - this.playerPos.z;
    const sd = Math.hypot(sdx, sdz);
    const dot = sd > 0.001 ? (sdx / sd) * forward.x + (sdz / sd) * forward.z : 1;

    if (sd <= def.range && (dot > 0.35 || def.lightBoost)) {
      this.smileyHits++;
      this.audio.playImpact(true);
      this.audio.playSmileyHurt();
      this.speakOnHit("hit-by-melee");
      this.addShake(0.07);
      this.camPunch = 0.06;
      this.hitStop = 0.07;
      const defeated = this.smiley.takeDamage(def.damage, def.stagger, this.playerPos);
      this.hud.toast(
        def.lightBoost
          ? `Salt-flame seared Smiley! (-${def.damage} HP)`
          : `Struck Smiley with ${def.name}! (-${def.damage} HP)`
      );
      if (defeated) {
        this.endRun("confrontation");
      }
    }
  }

  private updateThrownDumbbell(dt: number): void {
    const td = this.thrownDumbbell;
    if (!td) return;

    td.life -= dt;
    if (!td.landed) {
      td.vel.y -= 18 * dt;
      td.pos.addScaledVector(td.vel, dt);
      td.mesh.rotation.x += dt * 11;
      td.mesh.rotation.z += dt * 7;

      if (this.world.mimic.active) {
        const md = Math.hypot(td.pos.x - this.world.mimic.x, td.pos.z - this.world.mimic.z);
        if (md < 0.95) {
          this.exposeMimic();
          td.vel.multiplyScalar(-0.2);
          td.landed = true;
          td.pos.y = 0.16;
        }
      }

      if (this.smiley.state !== "defeated") {
        const sd = Math.hypot(td.pos.x - this.smiley.pos.x, td.pos.z - this.smiley.pos.z);
        if (sd < 0.95 && td.pos.y < 2.8) {
          this.smileyHits++;
          this.audio.playImpact(true);
          this.audio.playSmileyHurt();
          this.speakOnHit("hit-by-thrown-dumbbell");
          this.addShake(0.07);
          const def = WEAPONS.dumbbell;
          const defeated = this.smiley.takeDamage(def.damage, def.stagger, this.playerPos);
          this.hud.toast(`Direct hit! Iron Dumbbell staggered Smiley! (-${def.damage} HP)`);
          td.vel.multiplyScalar(-0.2);
          td.landed = true;
          td.pos.y = 0.16;
          if (defeated) this.endRun("confrontation");
        }
      }

      for (const c of this.world.colliders) {
        if (td.pos.x > c.minX && td.pos.x < c.maxX && td.pos.z > c.minZ && td.pos.z < c.maxZ) {
          td.vel.x *= -0.35;
          td.vel.z *= -0.35;
          this.audio.playClatter();
          break;
        }
      }

      if (td.pos.y <= 0.16) {
        td.pos.y = 0.16;
        td.landed = true;
        this.audio.playClatter();
      }
      td.mesh.position.copy(td.pos);
    }

    const distToPlayer = Math.hypot(td.pos.x - this.playerPos.x, td.pos.z - this.playerPos.z);
    if ((td.landed && distToPlayer < 1.35) || td.life <= 0) {
      this.scene.remove(td.mesh);
      this.thrownDumbbell = null;
      this.rebuildWeaponModel();
      if (td.life > 0) this.hud.toast("Picked up Iron Dumbbell.");
    }
  }

  private resolvePlayerMove(dx: number, dz: number): void {
    const r = 0.36;
    const blocked = (x: number, z: number) => {
      for (const c of this.world.colliders) {
        if (x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ) {
          return true;
        }
      }
      return false;
    };

    const nextX = this.playerPos.x + dx;
    if (!blocked(nextX, this.playerPos.z)) this.playerPos.x = nextX;
    const nextZ = this.playerPos.z + dz;
    if (!blocked(this.playerPos.x, nextZ)) this.playerPos.z = nextZ;
  }

  private updateEyesEvent(dt: number, closeEyesHeld: boolean, moving: boolean, smileyDist: number): void {
    if (this.activeHidingSpot || this.smiley.state === "defeated") {
      if (this.eyesEventPhase !== "idle") {
        this.eyesEventPhase = "idle";
        this.hud.setWhisper(null);
      }
      return;
    }

    if (this.eyesEventPhase === "idle") {
      if (smileyDist < 18) {
        this.eyesEventCooldown -= dt;
        if (this.eyesEventCooldown <= 0) {
          this.eyesEventPhase = "warning";
          this.eyesEventTimer = 2.8;
          this.eyesVoiceSpoken = false;
          this.audio.playWhisperSting();
          this.hud.setWhisper('"Open your eyes... Open your eyes..."  [HOLD C / LT / EYES]');
        }
      }
    } else if (this.eyesEventPhase === "warning") {
      this.eyesEventTimer -= dt;
      if (closeEyesHeld && !moving) {
        this.eyesEventPhase = "hold";
        this.eyesEventTimer = 3.0;
        this.hud.setWhisper(null);
        // Eyes closed, Smiley close by: he coaxes you to look.
        // The close-eyes edge in updateVoiceTriggers speaks "Open... open your eyes."
        this.eyesVoiceSpoken = true;
      } else if (this.eyesEventTimer <= 0) {
        this.eyesEventPhase = "idle";
        this.eyesEventCooldown = 28;
        this.hud.setWhisper(null);
        this.audio.playAmbushScreech();
        this.hud.triggerAmbushOverlay("YOU OPENED YOUR EYES!", 950);
        this.damagePlayer(55, "eyes");
      }
    } else if (this.eyesEventPhase === "hold") {
      if (!closeEyesHeld || moving) {
        this.eyesEventPhase = "idle";
        this.eyesEventCooldown = 26;
        this.audio.playAmbushScreech();
        this.hud.triggerAmbushOverlay("DON'T MOVE OR LOOK!", 950);
        this.damagePlayer(55, "eyes");
        return;
      }
      this.eyesEventTimer -= dt;
      this.hud.setEyesClosed(true, `Hold still... ${Math.max(0, this.eyesEventTimer).toFixed(1)}s`);
      if (this.eyesEventTimer <= 0) {
        this.eyesEventPhase = "idle";
        this.eyesEventCooldown = 34;
        this.hud.toast("The whispering fades... Smiley moved on.");
      }
    }
  }

  private updateClinicArm(dt: number): void {
    const trap = this.world.clinicArm;
    if (trap.cooldown > 0) trap.cooldown -= dt;

    if (trap.lungeTimer > 0) {
      trap.lungeTimer -= dt;
      trap.armMesh.visible = true;
      trap.armMesh.position.z = 17.6 - Math.sin((1 - trap.lungeTimer / 0.55) * Math.PI) * 1.6;
      if (trap.lungeTimer <= 0) trap.armMesh.visible = false;
      return;
    }

    const d = Math.hypot(this.playerPos.x - trap.x, this.playerPos.z - trap.z);
    if (d < 2.6 && trap.cooldown <= 0) {
      trap.lingerTime += dt;
      if (trap.lingerTime > 1.7) {
        trap.lingerTime = 0;
        trap.cooldown = 6.0;
        trap.lungeTimer = 0.55;
        this.audio.playAmbushScreech();
        this.hud.toast("A long furry arm lunged from the dark Clinic doorway!", true);
        this.damagePlayer(28, "caught");
      }
    } else {
      trap.lingerTime = Math.max(0, trap.lingerTime - dt * 1.5);
    }
  }

  private stepPlaying(dt: number): void {
    this.elapsedRun += dt;
    const inp = this.input.poll(dt);

    if (inp.pausePressed) {
      this.setPaused(true);
      return;
    }
    if (inp.mutePressed) {
      const muted = this.audio.toggleMute();
      const btn = document.getElementById("btn-mute");
      if (btn) btn.textContent = muted ? "MUTED" : "SFX";
    }

    const order: WeaponId[] = ["dumbbell", "lantern", "wrench", "ironbar"];
    if (inp.weaponSlotPressed !== null) {
      const id = order[inp.weaponSlotPressed - 1];
      if (id && this.ownedWeapons.includes(id)) this.equipWeapon(id);
    } else if (inp.weaponCyclePressed !== 0 && this.ownedWeapons.length > 0) {
      const curIdx = this.equippedWeapon ? this.ownedWeapons.indexOf(this.equippedWeapon) : 0;
      const nextIdx = (curIdx + inp.weaponCyclePressed + this.ownedWeapons.length) % this.ownedWeapons.length;
      this.equipWeapon(this.ownedWeapons[nextIdx]);
    }

    this.yaw -= inp.lookX;
    this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch - inp.lookY));

    if (this.eyesEventPhase !== "hold") {
      this.hud.setEyesClosed(inp.closeEyes, "Don't move. Wait for him to pass.");
    }

    if (this.activeHidingSpot && this.spottedAmbushTimer > 0) {
      this.spottedAmbushTimer -= dt;
      if (this.spottedAmbushTimer <= 0) {
        this.audio.playHorrorSting();
        this.hud.triggerAmbushOverlay("HE SAW YOU HIDE!", 1100);
        this.addShake(0.18);
        this.smiley.triggerLunge();
        this.speakLine("i-see-you", "ambush-saw-you-hide", { force: true });
        const spot = this.activeHidingSpot;
        this.activeHidingSpot = null;
        this.hud.setHiding(false);
        this.playerPos.copy(spot.exitPos);
        this.smiley.pos.set(spot.exitPos.x + 1.1, 0, spot.exitPos.z);
        this.damagePlayer(65, "ambush");
        if (this.mode !== "playing") return;
      }
    }

    let moving = false;
    let sprinting = false;
    if (!this.activeHidingSpot) {
      const moveMag = Math.hypot(inp.moveX, inp.moveZ);
      moving = moveMag > 0.08;
      if (moving && inp.sprint && this.stamina > 5 && !inp.closeEyes) {
        sprinting = true;
        this.stamina = Math.max(0, this.stamina - 28 * dt);
      } else {
        this.stamina = Math.min(100, this.stamina + 18 * dt);
      }

      const speed = inp.closeEyes ? 1.4 : sprinting ? 5.6 : 3.4;
      if (moving) {
        const forwardX = -Math.sin(this.yaw);
        const forwardZ = -Math.cos(this.yaw);
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        const dx = (forwardX * inp.moveZ + rightX * inp.moveX) * speed * dt;
        const dz = (forwardZ * inp.moveZ + rightZ * inp.moveX) * speed * dt;
        this.resolvePlayerMove(dx, dz);
        this.bobPhase += dt * (sprinting ? 13 : 8.5);
      }
    }

    if (!this.activeHidingSpot) {
      for (const hole of this.world.holes) {
        const d = Math.hypot(this.playerPos.x - hole.x, this.playerPos.z - hole.z);
        if (d < hole.radius) {
          this.mode = "falling";
          this.fallTimer = 1.15;
          this.audio.playFallWhoosh();
          this.hud.toast(`You slipped into the ${hole.name}!`, true);
          return;
        }
      }
    }

    if (this.world.mimic.active) {
      const md = Math.hypot(this.playerPos.x - this.world.mimic.x, this.playerPos.z - this.world.mimic.z);
      if (md < 5.5 && !this.world.mimic.talked) {
        this.world.mimic.talked = true;
        this.hud.toast('"I\'m your little brother." ...Wait. Something is wrong with his smile.');
      }
      if (md < 1.35) {
        this.exposeMimic();
      }
    }

    let prompt: string | null = null;
    let interactAction: (() => void) | null = null;

    if (this.activeHidingSpot) {
      prompt = `[E] Exit ${this.activeHidingSpot.label}`;
      interactAction = () => {
        if (!this.activeHidingSpot) return;
        this.playerPos.copy(this.activeHidingSpot.exitPos);
        this.activeHidingSpot = null;
        this.spottedAmbushTimer = 0;
        this.hud.setHiding(false);
        this.audio.playHideRustle(false);
      };
    } else {
      // Gather every interactable in range and use the closest one, so a nearby
      // clue/weapon can't steal the prompt from a hiding spot you're standing at.
      type Candidate = { dist: number; prompt: string; action: (() => void) | null };
      const candidates: Candidate[] = [];

      for (const c of this.world.clues) {
        const d = Math.hypot(this.playerPos.x - c.x, this.playerPos.z - c.z);
        if (!c.collected && d < 2.1) {
          candidates.push({
            dist: d,
            prompt: "[E] Pick up Clue: " + c.name,
            action: () => {
              c.collected = true;
              c.mesh.visible = false;
              this.audio.playClueChime();
              const found = this.world.clues.filter((x) => x.collected).length;
              this.hud.renderClues(found, this.world.clues.length);
              this.hud.toast("Clue " + found + "/4: " + c.name + " — " + c.lore);
            },
          });
        }
      }

      for (const w of this.world.weapons) {
        const d = Math.hypot(this.playerPos.x - w.x, this.playerPos.z - w.z);
        if (!w.collected && d < 2.1) {
          const def = WEAPONS[w.weaponId];
          candidates.push({
            dist: d,
            prompt: "[E] Pick up " + def.name,
            action: () => {
              w.collected = true;
              w.mesh.visible = false;
              this.audio.playWeaponPickup();
              if (!this.ownedWeapons.includes(w.weaponId)) {
                this.ownedWeapons.push(w.weaponId);
              }
              this.equipWeapon(w.weaponId);
              this.hud.toast("Equipped " + def.name + ": " + def.description);
            },
          });
        }
      }

      for (const b of this.world.barriers) {
        const d = Math.hypot(this.playerPos.x - b.x, this.playerPos.z - b.z);
        if (b.state === "upright" && d < 2.3) {
          candidates.push({
            dist: d,
            prompt: "[E] Push Orange Barrier (Trip Smiley)",
            action: () => {
              this.world.pushBarrier(b);
              this.barriersPushed++;
              this.audio.playBarrierCrash();
              this.addShake(0.05);
              {
                const bd = Math.hypot(this.smiley.pos.x - this.playerPos.x, this.smiley.pos.z - this.playerPos.z);
                if (this.smiley.state === "chase" || this.closeChaseMemory > 0 || bd < 9) {
                  this.speakEscape("barrier-knocked-over-to-block-him");
                }
              }
              this.hud.toast("Barrier knocked down! Another orange barrier warped down the hall...");
            },
          });
        }
      }

      for (const spot of this.world.hidingSpots) {
        const d = SmileyGame.distanceToHidingSpot(this.playerPos.x, this.playerPos.z, spot);
        if (d < spot.radius) {
          candidates.push({
            // Slight bias so standing right beside a hiding spot prefers hiding.
            dist: Math.max(0, d - 0.25),
            prompt: "[E] Hide in " + spot.label,
            action: () => {
              this.activeHidingSpot = spot;
              this.playerPos.copy(spot.hidePos);
              this.yaw = spot.lookYaw;
              this.pitch = 0;
              this.hud.setHiding(true, spot.label);
              this.audio.playHideRustle(true);
              this.hideTauntTimer = 2.2 + Math.random() * 1.5;
              if (this.lastSmileyCanSee && this.smiley.state !== "defeated") {
                this.spottedAmbushTimer = 0.85;
                this.speakLine("i-see-you", "spotted-entering-hiding", { force: true });
              } else {
                this.hud.toast("Hidden. Stay quiet until he passes.");
              }
            },
          });
        }
      }

      {
        const rd = Math.hypot(this.playerPos.x - this.world.riftPos.x, this.playerPos.z - this.world.riftPos.z);
        if (rd < 2.5) {
          const found = this.world.clues.filter((x) => x.collected).length;
          if (found >= this.world.clues.length) {
            candidates.push({ dist: rd, prompt: "[E] Enter Stabilized Escape Rift", action: () => this.endRun("escape") });
          } else {
            candidates.push({
              dist: rd,
              prompt: "Escape Rift Unstable — Need " + (this.world.clues.length - found) + " more Clue(s)",
              action: null,
            });
          }
        }
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => a.dist - b.dist);
        prompt = candidates[0].prompt;
        interactAction = candidates[0].action;
      }
    }

    this.hud.setPrompt(prompt);
    if (inp.interactPressed && interactAction) {
      interactAction();
      if (this.mode !== "playing") return;
    }

    if (this.attackCooldown > 0) this.attackCooldown -= dt;
    if (inp.attackPressed) {
      this.performAttack();
      if (this.mode !== "playing") return;
    }

    this.updateThrownDumbbell(dt);
    this.updateClinicArm(dt);

    const sRes = this.smiley.update(
      dt,
      this.totalTime,
      this.playerPos,
      Boolean(this.activeHidingSpot),
      this.world.colliders,
      this.world.barriers,
      (dmg) => this.damagePlayer(dmg, "caught"),
      () => {
        this.audio.playBarrierCrash();
        this.hud.toast("Smiley tripped over the fallen orange barrier!");
        if (this.closeChaseMemory > 0 || this.prevSmileyState === "chase") {
          this.speakEscape("smiley-tripped-barrier-after-chase");
        }
      }
    );
    this.lastSmileyCanSee = sRes.canSeePlayer;
    if (this.mode !== "playing") return;

    this.updateEyesEvent(dt, inp.closeEyes, moving, sRes.distToPlayer);
    if (this.mode !== "playing") return;

    const riftReady = this.world.clues.every((c) => c.collected);
    this.world.updateVisuals(this.totalTime, dt, riftReady);

    this.audio.updateAmbience(dt, sRes.distToPlayer, moving && !this.activeHidingSpot, sprinting, {
      hiding: Boolean(this.activeHidingSpot),
      eyesClosed: inp.closeEyes || this.eyesEventPhase === "hold",
    });

    // Footsteps synced to the walk/sprint bob (one step per half bob cycle)
    if (moving && !this.activeHidingSpot) {
      const stepIndex = Math.floor(this.bobPhase / Math.PI);
      if (stepIndex !== this.lastStepIndex) {
        this.lastStepIndex = stepIndex;
        this.audio.playFootstep(sprinting, stepIndex);
      }
    }

    this.updateVoiceTriggers(dt, inp.closeEyes, sRes.distToPlayer, sRes.canSeePlayer);

    // Smooth camera crouch/duck when sliding under the bed or entering/exiting hiding spots
    const targetCamY = this.playerPos.y;
    this.camY += (targetCamY - this.camY) * Math.min(1, dt * 7.5);
    const bobY = moving && !this.activeHidingSpot ? Math.sin(this.bobPhase) * (sprinting ? 0.065 : 0.045) : 0;
    let swayX = 0;
    let swayY = 0;
    let roll = 0;
    if (this.activeHidingSpot) {
      // Subtle scared breathing sway while hiding
      this.hidingBlend = Math.min(1, this.hidingBlend + dt * 3);
      swayY = Math.sin(this.totalTime * 2.1) * 0.012 * this.hidingBlend;
      swayX = Math.sin(this.totalTime * 1.3) * 0.008 * this.hidingBlend;
      roll = Math.sin(this.totalTime * 1.1) * 0.012 * this.hidingBlend;
    } else {
      this.hidingBlend = 0;
      if (!moving) {
        // idle breathing
        swayY = Math.sin(this.totalTime * 1.6) * 0.006;
      }
    }

    // Screen shake / camera kick
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeAmp > 0.0005) {
      this.shakeTime += dt;
      shakeX = (Math.sin(this.shakeTime * 71) * 0.6 + Math.sin(this.shakeTime * 113) * 0.4) * this.shakeAmp;
      shakeY = (Math.sin(this.shakeTime * 83 + 1.3) * 0.6 + Math.sin(this.shakeTime * 59) * 0.4) * this.shakeAmp;
      roll += Math.sin(this.shakeTime * 67) * this.shakeAmp * 0.35;
      this.shakeAmp *= Math.exp(-dt * 7);
    }
    this.camPunch += (0 - this.camPunch) * Math.min(1, dt * 10);

    this.camera.position.set(this.playerPos.x + swayX, this.camY + bobY + swayY + shakeY, this.playerPos.z);
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch + shakeX * 0.5 - this.camPunch;
    this.camera.rotation.z = roll;

    this.updateViewmodel(dt, moving, sprinting, bobY);

    if (this.voiceSubtitleTimer > 0) {
      this.voiceSubtitleTimer -= dt;
      if (this.voiceSubtitleTimer <= 0) this.hud.showVoiceSubtitle(null);
    }

    this.hud.updateStats(
      this.world.getAreaName(this.playerPos.x, this.playerPos.z),
      this.hp,
      this.stamina,
      this.smiley.hp,
      this.smiley.maxHp,
      this.smiley.damagedOnce && this.smiley.state !== "defeated",
      sRes.distToPlayer < 10
    );
  }

  private addShake(amount: number): void {
    this.shakeAmp = Math.min(0.25, Math.max(this.shakeAmp, amount));
  }

  /** Stereo pan for Smiley's voice: where he is relative to the direction the player faces. */
  private smileyPan(): number {
    const dx = this.smiley.pos.x - this.playerPos.x;
    const dz = this.smiley.pos.z - this.playerPos.z;
    const len = Math.hypot(dx, dz) || 1;
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    return (dx / len) * rightX + (dz / len) * rightZ;
  }

  private smileyDist(): number {
    return Math.hypot(this.smiley.pos.x - this.playerPos.x, this.smiley.pos.z - this.playerPos.z);
  }

  /**
   * Speak one of Com's lines. If another line is still playing, remember it briefly
   * (pending) so the moment isn't lost, and play it as soon as the voice is free.
   */
  private speakLine(line: VoiceLine, reason: string, opts?: { force?: boolean; chance?: number }): boolean {
    if (this.smiley.state === "defeated" && line !== "little-brother") return false;
    if (opts?.chance !== undefined && Math.random() > opts.chance) return false;
    const force = Boolean(opts?.force);
    const ok = this.audio.playVoiceLine(line, {
      distance: this.smileyDist(),
      pan: this.smileyPan(),
      reason,
      force,
    });
    if (!ok && !force) this.pendingLine = { line, reason, ttl: 4.0, force };
    return ok;
  }

  private speakOnHit(reason: string): void {
    if (this.hitVoiceCooldown > 0) return;
    // Hitting him: "I'm your little brother." (heard even if the hit defeats him)
    const ok = this.audio.playVoiceLine("little-brother", {
      distance: this.smileyDist(),
      pan: this.smileyPan(),
      reason,
      force: true,
    });
    if (ok) this.hitVoiceCooldown = 6.5;
  }

  private speakEscape(reason: string): void {
    if (this.escapeVoiceCooldown > 0 || this.smiley.state === "defeated") return;
    if (this.speakLine("almost-got-you", reason)) this.escapeVoiceCooldown = 9;
    else this.pendingLine = { line: "almost-got-you", reason, ttl: 3.5, force: false };
  }

  private updateVoiceTriggers(dt: number, closeEyes: boolean, smileyDist: number, canSee: boolean): void {
    const state = this.smiley.state;
    const alive = state !== "defeated";
    this.spotVoiceCooldown = Math.max(0, this.spotVoiceCooldown - dt);
    this.hitVoiceCooldown = Math.max(0, this.hitVoiceCooldown - dt);
    this.escapeVoiceCooldown = Math.max(0, this.escapeVoiceCooldown - dt);
    this.eyesVoiceCooldown = Math.max(0, this.eyesVoiceCooldown - dt);

    // Pending line: retry once the current line has finished.
    if (this.pendingLine) {
      this.pendingLine.ttl -= dt;
      if (this.pendingLine.ttl <= 0 || !alive) {
        this.pendingLine = null;
      } else if (!this.audio.isVoicePlaying()) {
        const p = this.pendingLine;
        const ok = this.audio.playVoiceLine(p.line, {
          distance: smileyDist,
          pan: this.smileyPan(),
          reason: p.reason,
        });
        if (ok) {
          if (p.line === "almost-got-you") this.escapeVoiceCooldown = 9;
          if (p.line === "open-your-eyes") this.eyesVoiceCooldown = 6;
          if (p.line === "i-see-you") this.spotVoiceCooldown = 8;
          this.pendingLine = null;
        }
      }
    }

    // 4. The player actually closes their eyes -> "Open... open your eyes."
    //    (whether or not Smiley is nearby; cooldown stops tap-spam)
    if (closeEyes && !this.wasCloseEyes && alive) {
      if (this.eyesVoiceCooldown <= 0) {
        if (this.speakLine("open-your-eyes", this.eyesEventPhase !== "idle" ? "eyes-closed-during-event" : "eyes-closed")) {
          this.eyesVoiceCooldown = 6;
          this.eyesVoiceSpoken = true;
        }
      }
    }
    this.wasCloseEyes = closeEyes;

    // 3. Hiding while Smiley searches nearby -> "Where are you?" every ~8-12 s.
    if (this.activeHidingSpot && alive) {
      if (smileyDist <= 10 && this.spottedAmbushTimer <= 0) {
        this.hideTauntTimer -= dt;
        if (this.hideTauntTimer <= 0) {
          if (this.speakLine("where-are-you", "hiding-smiley-searching")) {
            this.hideTauntTimer = 8 + Math.random() * 4;
          } else {
            this.hideTauntTimer = 1.0;
            if (this.pendingLine?.line === "where-are-you") this.pendingLine = null;
          }
        }
      }
    }

    // 1. Smiley spots the player -> "I see you."
    if (canSee && !this.wasCanSee && alive && !this.activeHidingSpot) {
      if (this.spotVoiceCooldown <= 0) {
        this.speakLine("i-see-you", "smiley-spotted-player");
        this.spotVoiceCooldown = 8;
      }
    }
    this.wasCanSee = canSee;

    // 5. Breaking away from a close chase -> "I almost got you."
    if (state === "chase" && smileyDist < 7) this.closeChaseMemory = 3.0;
    else this.closeChaseMemory = Math.max(0, this.closeChaseMemory - dt);
    if (this.prevSmileyState === "chase" && (state === "search" || state === "patrol") && alive && !this.activeHidingSpot) {
      if (this.closeChaseMemory > 0 && smileyDist < 14) this.speakEscape("broke-line-of-sight-after-close-chase");
    }

    // Chase: no roar. He stays quiet, only letting a suppressed chuckle slip every ~3.2-5.5 s.
    if (state === "chase" && alive && !this.activeHidingSpot) {
      this.chaseChuckleTimer -= dt;
      if (this.chaseChuckleTimer <= 0) {
        if (!this.audio.isVoicePlaying() && this.audio.playChaseChuckle({ distance: smileyDist, pan: this.smileyPan() })) {
          this.voiceEvents.push({ reason: "chase-suppressed-chuckle", take: 6, t: this.totalTime });
          this.chaseChuckleTimer = 3.2 + Math.random() * 2.3;
        } else {
          this.chaseChuckleTimer = 0.6;
        }
      }
    } else if (state !== "chase") {
      this.chaseChuckleTimer = Math.min(this.chaseChuckleTimer, 1.2 + Math.random() * 1.2);
    }

    this.prevSmileyState = state;
  }

  /** First-person hand / weapon animation: breathing sway, bob, equip, swing, throw. */
  private updateViewmodel(dt: number, moving: boolean, sprinting: boolean, bobY: number): void {
    const base = { x: 0.36, y: -0.32, z: -0.58 };
    let px = base.x;
    let py = base.y;
    let pz = base.z;
    let rx = 0;
    let ry = 0;
    let rz = 0;

    // Idle breathing sway
    const bt = this.totalTime;
    px += Math.sin(bt * 1.5) * 0.006;
    py += Math.sin(bt * 1.9) * 0.008;
    rz += Math.sin(bt * 1.2) * 0.015;

    // Walk / sprint bob (figure-eight)
    if (moving && !this.activeHidingSpot) {
      const amp = sprinting ? 1.7 : 1;
      px += Math.cos(this.bobPhase * 0.5) * 0.018 * amp;
      py += Math.abs(Math.sin(this.bobPhase)) * -0.02 * amp + bobY * 0.3;
      rz += Math.sin(this.bobPhase * 0.5) * 0.04 * amp;
      if (sprinting) rx += 0.18;
    }

    // Equip / switch: drop out of view then raise
    if (this.equipAnim < 1) {
      this.equipAnim = Math.min(1, this.equipAnim + dt * 3.2);
    }
    const eq = this.equipAnim;
    const drop = 1 - Math.sin(eq * Math.PI * 0.5);
    py -= drop * 0.38;
    rx -= drop * 0.9;
    rz += drop * 0.3;

    // Melee wind-up + swing arc (with hit-stop freeze on impact)
    if (this.swingAnim > 0) {
      if (this.hitStop > 0) {
        this.hitStop -= dt;
      } else {
        this.swingAnim = Math.max(0, this.swingAnim - dt * 3.4);
      }
      const p = 1 - this.swingAnim; // 0..1
      if (p < 0.28) {
        // wind-up: pull back and up
        const w = p / 0.28;
        const e = w * w;
        px += 0.08 * e;
        py += 0.1 * e;
        pz += 0.12 * e;
        rx += 0.9 * e;
        ry -= 0.35 * e;
      } else {
        // slash down and across toward the centre of the view
        const sw = Math.min(1, (p - 0.28) / 0.32);
        const e = 1 - Math.pow(1 - sw, 3);
        const back = p > 0.6 ? (p - 0.6) / 0.4 : 0;
        const k = e * (1 - back);
        px += 0.08 - 0.34 * k;
        py += 0.1 - 0.26 * k;
        pz += 0.12 - 0.36 * k;
        rx += 0.9 - 2.1 * k;
        ry += -0.35 + 0.8 * k;
        rz -= 0.6 * k;
      }
    }

    // Throw animation: wind back then whip forward
    if (this.throwAnim > 0) {
      this.throwAnim = Math.max(0, this.throwAnim - dt * 2.6);
      const p = 1 - this.throwAnim;
      if (p < 0.35) {
        const w = p / 0.35;
        pz += 0.16 * w;
        py += 0.06 * w;
        rx += 0.8 * w;
      } else {
        const f = Math.min(1, (p - 0.35) / 0.3);
        const e = 1 - Math.pow(1 - f, 3);
        const back = p > 0.65 ? (p - 0.65) / 0.35 : 0;
        pz += 0.16 - 0.42 * e * (1 - back * 0.5);
        py += 0.06 + 0.08 * e;
        rx += 0.8 - 1.9 * e * (1 - back);
      }
    }

    // Hide the viewmodel a little while crouched under furniture
    if (this.activeHidingSpot) py -= 0.12;

    this.weaponGroup.position.set(px, py, pz);
    this.weaponGroup.rotation.set(rx, ry, rz);
  }

  private stepFalling(dt: number): void {
    this.fallTimer -= dt;
    this.playerPos.y -= 11.5 * dt;
    this.camera.position.copy(this.playerPos);
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.x = Math.min(1.4, this.camera.rotation.x + dt * 2.2);
    this.camera.rotation.z += dt * 1.4;
    if (this.fallTimer <= 0) {
      this.camera.rotation.z = 0;
      this.endRun("fall");
    }
  }

  /** Controller / TV-remote activity hides touch controls; a screen touch brings them back. */
  private updateControllerTouchVisibility(): void {
    const pad = readMenuPad();
    if (pad.anyActivity && !this.controllerInUse) {
      this.controllerInUse = true;
      this.input.setTouchHiddenForController(true);
    }
  }

  private bindControllerTouchRestore(): void {
    const restore = () => {
      if (!this.controllerInUse) return;
      this.controllerInUse = false;
      this.input.setTouchHiddenForController(false);
    };
    window.addEventListener("touchstart", restore, { passive: true });
  }

  private menuItems(): HTMLElement[] {
    if (this.mode === "title") {
      return [
        document.getElementById("btn-start"),
        ...Array.from(document.querySelectorAll<HTMLElement>("#title-screen .q-btn")),
      ].filter((e): e is HTMLElement => Boolean(e));
    }
    if (this.mode === "paused") {
      return [
        document.getElementById("btn-resume"),
        document.getElementById("btn-restart-pause"),
        ...Array.from(document.querySelectorAll<HTMLElement>("#pause-screen .q-btn")),
      ].filter((e): e is HTMLElement => Boolean(e));
    }
    if (this.mode === "ended") {
      return [document.getElementById("btn-restart")].filter((e): e is HTMLElement => Boolean(e));
    }
    return [];
  }

  private setMenuFocus(index: number): void {
    const items = this.menuItems();
    document.querySelectorAll(".tv-focus").forEach((e) => e.classList.remove("tv-focus"));
    if (items.length === 0) return;
    this.pauseChoice = ((index % items.length) + items.length) % items.length;
    const el = items[this.pauseChoice];
    el.classList.add("tv-focus");
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }

  private clearMenuFocus(): void {
    document.querySelectorAll(".tv-focus").forEach((e) => e.classList.remove("tv-focus"));
  }

  private menuMove(dir: number): void {
    this.setMenuFocus(this.pauseChoice + dir);
  }

  private menuConfirm(): void {
    const items = this.menuItems();
    const el = items[this.pauseChoice] ?? items[0];
    this.audio.unlock();
    if (el) el.click();
  }

  private menuBack(): void {
    if (this.mode === "paused") this.setPaused(false);
  }

  private menuRestart(): void {
    if (this.mode === "paused" || this.mode === "ended") {
      this.audio.unlock();
      this.startRun();
    }
  }

  /** Gamepad polling for title / pause / ending screens. */
  private stepMenu(): void {
    const pad = readMenuPad();
    const prev = this.menuPadPrev;
    this.menuPadPrev = pad;
    if (!pad.connected) return;
    if (!prev) return;
    const edge = (k: keyof MenuPadState) => Boolean(pad[k]) && !prev[k];
    if (edge("up")) this.menuMove(-1);
    if (edge("down")) this.menuMove(1);
    if (edge("confirm") || edge("start")) this.menuConfirm();
    if (edge("back")) this.menuBack();
    if (edge("restart")) this.menuRestart();
  }

  private bindMenuKeyboard(): void {
    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      const inMenu = this.mode === "title" || this.mode === "paused" || this.mode === "ended";
      if (!inMenu) {
        // Back / remote Back during play is handled by Escape in InputManager (pause).
        return;
      }
      const k = e.key;
      const code = e.code;
      const confirm =
        k === "Enter" || code === "Enter" || code === "NumpadEnter" || code === "Space" || k === " " || k === "Select";
      const up = code === "ArrowUp" || k === "ArrowUp";
      const down = code === "ArrowDown" || k === "ArrowDown";
      const left = code === "ArrowLeft" || k === "ArrowLeft";
      const right = code === "ArrowRight" || k === "ArrowRight";
      const back = code === "Escape" || k === "Escape" || k === "BrowserBack" || k === "GoBack" || code === "Backspace";
      const restart = code === "KeyR" || code === "KeyY";
      if (confirm || up || down || left || right || back || restart) e.preventDefault();
      if (up || left) this.menuMove(-1);
      else if (down || right) this.menuMove(1);
      else if (confirm) this.menuConfirm();
      else if (back) this.menuBack();
      else if (restart) this.menuRestart();
      // TV remote D-pad / controller keys count as controller use.
      if (this.isTv || up || down || left || right) {
        this.controllerInUse = true;
        this.input.setTouchHiddenForController(true);
      }
    });
  }

  /** Distance from a point to a hiding spot (to its furniture footprint when bounds are set). */
  private static distanceToHidingSpot(px: number, pz: number, spot: HidingSpot): number {
    if (spot.bounds) {
      const cx = Math.max(spot.bounds.minX, Math.min(px, spot.bounds.maxX));
      const cz = Math.max(spot.bounds.minZ, Math.min(pz, spot.bounds.maxZ));
      return Math.hypot(px - cx, pz - cz);
    }
    return Math.hypot(px - spot.x, pz - spot.z);
  }

  /** Tapping the on-screen prompt pill also interacts (handy on touch devices). */
  private bindPromptTap(): void {
    const el = document.getElementById("interact-prompt");
    if (!el) return;
    let lastTouch = 0;
    const fire = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.mode === "playing") this.input.queueInteract();
    };
    el.addEventListener(
      "touchstart",
      (e) => {
        lastTouch = performance.now();
        fire(e);
      },
      { passive: false }
    );
    el.addEventListener("click", (e) => {
      if (performance.now() - lastTouch < 800) return;
      fire(e);
    });
  }

  private loop = (): void => {
    requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.totalTime += dt;

    this.updateControllerTouchVisibility();
    if (this.mode === "playing") {
      this.stepPlaying(dt);
    } else if (this.mode === "title" || this.mode === "paused" || this.mode === "ended") {
      this.stepMenu();
      if (this.mode === "title") {
        this.camera.position.set(-15.5, 1.5, 15.0);
        this.camera.lookAt(-12, 1.3, 10 + Math.sin(this.totalTime * 0.35) * 2.0);
        this.world.updateVisuals(this.totalTime, dt, false);
      }
    } else if (this.mode === "falling") {
      this.stepFalling(dt);
    }

    this.renderer.render(this.scene, this.camera);
  };
}
