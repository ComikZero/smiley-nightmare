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
  private mode: "title" | "playing" | "paused" | "falling" | "killcam" | "ended" = "title";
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

  // Heart-rate watch
  private watchGroup: THREE.Group = new THREE.Group();
  private watchRaised = false;
  private watchBlend = 0;
  private watchFaceCanvas: HTMLCanvasElement = document.createElement("canvas");
  private watchFaceTex: THREE.CanvasTexture | null = null;
  private watchDrawTimer = 0;
  private bpm = 70;
  private ecgPhase = 0;
  private heartLevel: "calm" | "uneasy" | "danger" = "calm";

  // Safe / danger state (shared by the cues and the watch)
  private hideThreat = false;
  private eyesThreat = false;
  private eyesWereClosed = false;
  private hideCueWasSafe: boolean | null = null;
  private eyesCueWasSafe: boolean | null = null;

  // Jumpscare kill sequence
  private killTimer = 0;
  private killDuration = 1.25;
  private killVariant: "catch" | "ambush" | "eyes" = "catch";
  private killEnding: GameStats["ending"] = "caught";
  private killAnchor = new THREE.Vector3();
  private killYaw = 0;
  private killPitch = 0;
  private killLight: THREE.PointLight | null = null;
  public killLog: { variant: string; started: number; ended: number | null }[] = [];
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

    // First-person left-wrist heart-rate watch (bottom-left, raised on demand)
    this.buildWatch();
    this.camera.add(this.watchGroup);

    this.killLight = new THREE.PointLight(0xff2020, 0, 6, 1.2);
    this.killLight.position.set(0, 0, -0.8);
    this.camera.add(this.killLight);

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
    this.smiley.clearKillPose();
    this.watchRaised = false;
    this.watchBlend = 0;
    this.watchGroup.visible = false;
    this.hud.setWatchRaised(false, this.input.isTouchEnabled());
    this.bpm = 70;
    this.heartLevel = "calm";
    this.hideThreat = false;
    this.eyesThreat = false;
    this.eyesWereClosed = false;
    this.hideCueWasSafe = null;
    this.eyesCueWasSafe = null;
    this.hud.setHidingCue(null);
    this.hud.setEyesCue(null);
    this.hud.setKillStrobe(null);
    if (this.killLight) this.killLight.intensity = 0;
    this.weaponGroup.visible = true;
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

  private damagePlayer(amount: number, cause: "caught" | "ambush" | "eyes", fromSmiley = true): void {
    this.hp = Math.max(0, this.hp - amount);
    // Survived his lunge: he almost got you.
    if (cause === "caught" && this.hp > 0) this.speakEscape("survived-smiley-lunge");
    this.hud.flashDamage();
    this.audio.playThud(true);
    this.addShake(cause === "ambush" ? 0.16 : 0.09);
    if (this.hp <= 0) {
      if (fromSmiley && this.mode === "playing") {
        this.startKillSequence(cause === "ambush" ? "ambush" : cause === "eyes" ? "eyes" : "catch", cause);
      } else {
        this.endRun(cause);
      }
    }
  }

  private exposeMimic(): void {
    if (!this.world.mimic.active || this.world.mimic.exposed) return;
    this.world.mimic.exposed = true;
    this.world.mimic.active = false;
    this.world.mimic.mesh.visible = false;
    this.smiley.spawnAt(this.world.mimic.x, this.world.mimic.z);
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

  /**
   * "Don't open your eyes" event. Opening your eyes (or moving) is only lethal when
   * Smiley is right in your face (<= 2.4 m). From further away it is just tension.
   */
  private updateEyesEvent(dt: number, closeEyesHeld: boolean, moving: boolean, smileyDist: number): void {
    if (this.activeHidingSpot || this.smiley.state === "defeated" || !this.smiley.spawned) {
      if (this.eyesEventPhase !== "idle") {
        this.eyesEventPhase = "idle";
        this.hud.setWhisper(null);
      }
      return;
    }
    // Lethal only when he is right in your face AND you are looking straight at him.
    const inFace = smileyDist <= SmileyGame.FACE_KILL_DIST && this.facingSmiley();
    const closeBody = smileyDist <= SmileyGame.FACE_KILL_DIST;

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
        this.eyesVoiceSpoken = true;
      } else if (this.eyesEventTimer <= 0) {
        this.eyesEventPhase = "idle";
        this.eyesEventCooldown = 28;
        this.hud.setWhisper(null);
        if (inFace) {
          this.audio.playAmbushScreech();
          this.hud.triggerAmbushOverlay("YOU OPENED YOUR EYES!", 950);
          this.damagePlayer(55, "eyes");
        } else {
          // He's not in your face: looking is safe, just unnerving.
          this.addShake(0.04);
          this.hud.toast("You kept your eyes open... he's watching from the dark, but he's not close enough to reach you.");
        }
      }
    } else if (this.eyesEventPhase === "hold") {
      if (!closeEyesHeld || moving) {
        const opened = !closeEyesHeld;
        this.eyesEventPhase = "idle";
        this.eyesEventCooldown = 26;
        // Opened eyes: deadly only if he's in your face and you're looking at him.
        // Moved with eyes still shut: deadly only if he's right on top of you.
        if (opened ? inFace : closeBody) {
          this.audio.playAmbushScreech();
          this.hud.triggerAmbushOverlay("DON'T MOVE OR LOOK!", 950);
          this.damagePlayer(55, "eyes");
        } else {
          this.addShake(0.03);
          this.hud.toast(
            opened
              ? "You opened your eyes... he's somewhere out there, but not in your face. You're okay."
              : "You moved... he heard you, but he's not close enough to reach you."
          );
        }
        return;
      }
      this.eyesEventTimer -= dt;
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
        this.damagePlayer(28, "caught", false);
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
    if (inp.watchPressed) this.toggleWatch();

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
        // A lethal ambush keeps you under the bed for the crawl-in kill sequence.
        if (this.hp - 65 > 0) {
          this.activeHidingSpot = null;
          this.hud.setHiding(false);
          this.playerPos.copy(spot.exitPos);
        }
        this.smiley.pos.set(spot.exitPos.x + 1.1, 0, spot.exitPos.z);
        this.damagePlayer(65, "ambush");
        if (this.mode === "playing" && this.activeHidingSpot) {
          this.activeHidingSpot = null;
          this.hud.setHiding(false);
          this.playerPos.copy(spot.exitPos);
        }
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
              if (found === 1 && !this.smiley.spawned) this.spawnSmileyAfterFirstClue();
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
    this.updateThreatAndCues(dt, inp.closeEyes || this.eyesEventPhase === "hold");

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

  private static readonly FACE_KILL_DIST = 2.4;

  /** True when the camera is aimed at Smiley (within ~57 degrees horizontally). */
  private facingSmiley(): boolean {
    const dx = this.smiley.pos.x - this.playerPos.x;
    const dz = this.smiley.pos.z - this.playerPos.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.001) return true;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    return (dx / len) * fx + (dz / len) * fz > 0.55;
  }

  /** Smiley enters the house after the first clue, far away from the player (another room / corridor). */
  private spawnSmileyAfterFirstClue(): void {
    const spots: [number, number][] = [
      [0, -13],
      [0, 0],
      [0, 12.5],
      [-8, 12.5],
      [-12, -9.5],
      [12, 9.6],
      [12, -10],
      [19, -14],
      [20, 14],
      [-18, -14],
      [17, 3],
      [-18.5, 15],
    ];
    const insideWall = (x: number, z: number) =>
      this.world.colliders.some(
        (c) => c.tag !== "barrier" && x + 0.5 > c.minX && x - 0.5 < c.maxX && z + 0.5 > c.minZ && z - 0.5 < c.maxZ
      );
    let best: [number, number] | null = null;
    let bestScore = Infinity;
    let farthest: [number, number] = spots[0];
    let farthestD = -1;
    for (const sp of spots) {
      if (insideWall(sp[0], sp[1])) continue;
      const d = Math.hypot(sp[0] - this.playerPos.x, sp[1] - this.playerPos.z);
      if (d > farthestD) {
        farthestD = d;
        farthest = sp;
      }
      if (d < 16) continue;
      // Prefer a fair distance of about 17-22 m rather than the very far corner.
      const score = d <= 23 ? Math.abs(d - 19) : 10 + (d - 23);
      if (score < bestScore) {
        bestScore = score;
        best = sp;
      }
    }
    const pick = best ?? farthest;
    this.smiley.spawnAt(pick[0], pick[1]);
    this.audio.playDreadSwell();
    this.hud.toast("Something just entered the house...", true);
    this.spawnInfo = { x: pick[0], z: pick[1], dist: Math.hypot(pick[0] - this.playerPos.x, pick[1] - this.playerPos.z) };
  }
  public spawnInfo: { x: number; z: number; dist: number } | null = null;

  private toggleWatch(): void {
    this.watchRaised = !this.watchRaised;
    this.audio.playWatchBeep();
    document.body.classList.toggle("touch-ui", this.input.isTouchEnabled());
    this.hud.setWatchRaised(this.watchRaised, this.input.isTouchEnabled());
  }

  /**
   * Shared threat model. While hiding: danger if Smiley is within 13 m (or actively
   * searching / chasing within 16 m); safe again only once he is beyond 14 m.
   * While eyes are closed: danger if he is right near you (<= 4.5 m) or the
   * "open your eyes" event is running with him within 6 m.
   */
  private updateThreatAndCues(dt: number, eyesClosed: boolean): void {
    const spawned = this.smiley.spawned && this.smiley.state !== "defeated";
    const d = spawned ? this.smileyDist() : 999;
    const st = this.smiley.state;
    const hiding = Boolean(this.activeHidingSpot);

    if (hiding && spawned) {
      const hunting = (st === "search" || st === "chase") && d <= 16;
      if (this.spottedAmbushTimer > 0 || d <= 13 || hunting) this.hideThreat = true;
      else if (d > 14 && !hunting) this.hideThreat = false;
    } else {
      this.hideThreat = false;
    }

    if (eyesClosed && spawned && !hiding) {
      const eventNear = this.eyesEventPhase !== "idle" && d <= 6;
      if (d <= 4.5 || eventNear || (st === "chase" && d <= 6)) this.eyesThreat = true;
      else if (d > 5.2 && !eventNear) this.eyesThreat = false;
    } else {
      this.eyesThreat = false;
    }

    if (hiding) {
      const safe = !this.hideThreat;
      if (this.hideCueWasSafe === false && safe) this.audio.playRelief();
      this.hideCueWasSafe = safe;
      const touch = this.input.isTouchEnabled();
      this.hud.setHidingCue(
        safe ? "safe" : "danger",
        safe
          ? touch
            ? "SAFE — Coast is clear (tap EXIT to come out)"
            : "SAFE — Coast is clear (press E / EXIT to come out)"
          : "DANGER — Stay hidden (he's close)"
      );
    } else {
      this.hideCueWasSafe = null;
      this.hud.setHidingCue(null);
    }

    if (eyesClosed && !hiding) {
      const safe = !this.eyesThreat;
      if (this.eyesCueWasSafe === false && safe) this.audio.playRelief();
      this.eyesCueWasSafe = safe;
      this.hud.setEyesCue(
        safe ? "safe" : "danger",
        safe ? "SAFE — You can open your eyes now" : "Don't open them yet... he's right there"
      );
    } else {
      this.eyesCueWasSafe = null;
      this.hud.setEyesCue(null);
    }
    this.eyesWereClosed = eyesClosed;

    this.updateHeartRate(dt, spawned, d, hiding, eyesClosed);
  }

  private updateHeartRate(dt: number, spawned: boolean, d: number, hiding: boolean, eyesClosed: boolean): void {
    let level: "calm" | "uneasy" | "danger" = "calm";
    let target = 70;
    if (hiding) {
      if (this.hideThreat) {
        level = "danger";
        target = 150 + Math.max(0, 13 - Math.min(d, 13)) * 2.1;
      } else {
        level = "calm";
        target = 74;
      }
    } else if (eyesClosed) {
      if (this.eyesThreat) {
        level = "danger";
        target = 148 + Math.max(0, 5 - Math.min(d, 5)) * 5;
      } else {
        // Safe to open your eyes: the watch agrees with the SAFE cue.
        level = "calm";
        target = 74;
      }
    } else if (spawned) {
      const chasing = this.smiley.state === "chase";
      if (d <= 5 || (chasing && d <= 9)) {
        level = "danger";
        target = 142 + Math.max(0, 9 - Math.min(d, 9)) * 4;
      } else if (d <= 13 || chasing) {
        level = "uneasy";
        target = 96 + Math.max(0, 13 - Math.min(d, 13)) * 3.2;
      } else {
        level = "calm";
        target = 72;
      }
    }
    target = Math.min(178, target);
    this.bpm += (target - this.bpm) * Math.min(1, dt * 3.0);
    this.heartLevel = level;
    this.ecgPhase = (this.ecgPhase + dt * (this.bpm / 60)) % 1;

    const want = this.watchRaised ? 1 : 0;
    this.watchBlend += (want - this.watchBlend) * Math.min(1, dt * 9);
    if (Math.abs(want - this.watchBlend) < 0.002) this.watchBlend = want;
    const b = this.watchBlend;
    this.watchGroup.visible = b > 0.01;
    const ease = 1 - Math.pow(1 - b, 2);
    this.watchGroup.position.set(-0.3 + (1 - ease) * -0.05, -0.78 + ease * 0.5, -0.62 + (1 - ease) * 0.1);
    this.watchGroup.rotation.set(0.55 + ease * 0.62, 0.18, 0.12 - ease * 0.1);
    if (level === "danger") {
      this.watchGroup.position.x += Math.sin(this.totalTime * 38) * 0.003;
      this.watchGroup.position.y += Math.cos(this.totalTime * 41) * 0.003;
    }

    this.watchDrawTimer -= dt;
    if (this.watchDrawTimer <= 0 && (b > 0.01 || this.watchRaised)) {
      this.watchDrawTimer = 1 / 30;
      this.drawWatch();
    }
  }

  private buildWatch(): void {
    const g = this.watchGroup;
    const skin = new THREE.MeshLambertMaterial({ color: 0xc9a084 });
    const sleeve = new THREE.MeshLambertMaterial({ color: 0x2b3446 });
    const strapMat = new THREE.MeshLambertMaterial({ color: 0x0d0f14 });
    const caseMat = new THREE.MeshLambertMaterial({ color: 0x1c1f26 });

    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.085, 0.46), sleeve);
    forearm.position.set(0, -0.02, 0.3);
    const wrist = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.07, 0.1), skin);
    wrist.position.set(0, 0, 0.05);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.06, 0.14), skin);
    hand.position.set(0, 0.005, -0.08);
    const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.055, 0.06), skin);
    fingers.position.set(0, 0.0, -0.17);
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.085, 0.075), strapMat);
    strap.position.set(0, 0, 0.03);
    const caseMesh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.022, 0.085), caseMat);
    caseMesh.position.set(0, 0.05, 0.03);

    this.watchFaceCanvas.width = 256;
    this.watchFaceCanvas.height = 160;
    this.watchFaceTex = new THREE.CanvasTexture(this.watchFaceCanvas);
    this.watchFaceTex.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.1, 0.064),
      new THREE.MeshBasicMaterial({ map: this.watchFaceTex })
    );
    screen.rotation.x = -Math.PI / 2;
    screen.position.set(0, 0.062, 0.03);
    g.add(forearm, wrist, hand, fingers, strap, caseMesh, screen);
    g.visible = false;
  }

  /** Draws the watch face (BPM, status, scrolling ECG) to both the 3D screen and the readable overlay. */
  private drawWatch(): void {
    const colors = { calm: "#34d399", uneasy: "#fbbf24", danger: "#f87171" } as const;
    const labels = { calm: "CALM", uneasy: "UNEASY", danger: "DANGER" } as const;
    const col = colors[this.heartLevel];
    const bpm = Math.round(this.bpm);
    const pulse = this.heartLevel === "danger" ? 0.75 + 0.25 * Math.sin(this.totalTime * (this.bpm / 60) * Math.PI * 2) : 1;

    const paint = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#07090d";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(255,255,255,0.16)";
      ctx.lineWidth = Math.max(2, w * 0.012);
      ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += w / 12) {
        ctx.beginPath();
        ctx.moveTo(x, h * 0.42);
        ctx.lineTo(x, h * 0.95);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(200,210,220,0.75)";
      ctx.font = "600 " + Math.round(h * 0.1) + "px monospace";
      ctx.textAlign = "left";
      ctx.fillText("\u2665 HEART RATE", w * 0.06, h * 0.15);

      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = col;
      ctx.shadowColor = col;
      ctx.shadowBlur = h * 0.08;
      ctx.font = "800 " + Math.round(h * 0.3) + "px monospace";
      ctx.fillText(String(bpm), w * 0.06, h * 0.42);
      ctx.restore();
      const numW = ctx.measureText(String(bpm)).width;
      ctx.fillStyle = "rgba(220,225,230,0.8)";
      ctx.font = "600 " + Math.round(h * 0.1) + "px monospace";
      ctx.fillText("BPM", w * 0.08 + numW, h * 0.41);

      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = col;
      ctx.textAlign = "right";
      ctx.font = "800 " + Math.round(h * 0.15) + "px monospace";
      ctx.fillText(labels[this.heartLevel], w * 0.94, h * 0.17);
      ctx.restore();

      const top = h * 0.5;
      const base = h * 0.76;
      const amp = h * 0.22;
      const ecg = (ph: number) => {
        const g = (c: number, wdt: number, a: number) => a * Math.exp(-Math.pow((ph - c) / wdt, 2));
        return g(0.18, 0.035, 0.18) - g(0.36, 0.012, 0.12) + g(0.4, 0.014, 1.0) - g(0.44, 0.014, 0.28) + g(0.62, 0.05, 0.3);
      };
      ctx.save();
      ctx.beginPath();
      ctx.rect(w * 0.04, top, w * 0.92, h * 0.46);
      ctx.clip();
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(2, h * 0.018);
      ctx.shadowColor = col;
      ctx.shadowBlur = h * 0.06;
      ctx.beginPath();
      const beatsAcross = 2.2;
      for (let i = 0; i <= 120; i++) {
        const x = w * 0.04 + (i / 120) * w * 0.92;
        const ph = (((i / 120) * beatsAcross - this.ecgPhase * beatsAcross) % 1 + 1) % 1;
        const y = base - ecg(ph) * amp;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    const fctx = this.watchFaceCanvas.getContext("2d");
    if (fctx) {
      paint(fctx, this.watchFaceCanvas.width, this.watchFaceCanvas.height);
      if (this.watchFaceTex) this.watchFaceTex.needsUpdate = true;
    }
    const overlay = this.hud.getWatchCanvas();
    const octx = overlay?.getContext("2d");
    if (overlay && octx) paint(octx, overlay.width, overlay.height);
  }

  // ------------------------------------------------------------------ kill sequence
  private startKillSequence(variant: "catch" | "ambush" | "eyes", ending: GameStats["ending"]): void {
    this.mode = "killcam";
    this.killVariant = variant;
    this.killEnding = ending;
    this.killTimer = 0;
    this.killDuration = variant === "ambush" ? 1.35 : 1.25;
    this.killLog.push({ variant, started: this.totalTime, ended: null });

    this.input.active = false;
    this.input.syncTouchVisibility();
    this.weaponGroup.visible = false;
    this.watchRaised = false;
    this.watchBlend = 0;
    this.watchGroup.visible = false;
    this.hud.setWatchRaised(false, this.input.isTouchEnabled());
    this.hud.setEyesClosed(false);
    this.hud.setHiding(false);
    this.hud.setHidingCue(null);
    this.hud.setEyesCue(null);
    this.hud.setWhisper(null);
    this.hud.setPrompt(null);
    this.hud.showVoiceSubtitle(null);
    this.audio.stopVoice();

    if (variant === "ambush" && this.activeHidingSpot) {
      this.playerPos.copy(this.activeHidingSpot.hidePos);
      this.camY = this.activeHidingSpot.hidePos.y;
    }
    this.activeHidingSpot = null;
    this.killAnchor.copy(this.camera.position);
    if (variant === "ambush") this.killAnchor.y = Math.min(this.killAnchor.y, this.camY);
    this.killYaw = this.yaw;
    this.killPitch = variant === "ambush" ? 0 : this.pitch * 0.3;

    if (!this.smiley.spawned) this.smiley.spawnAt(this.playerPos.x, this.playerPos.z - 1);
    this.smiley.group.visible = true;

    this.audio.playKillImpact();
    if (variant === "catch") this.audio.playChaseChuckle({ distance: 0.5, pan: 0 });
    else
      this.audio.playVoiceLine("i-see-you", {
        distance: 0.5,
        pan: 0,
        reason: "kill-" + variant,
        force: true,
      });
    this.hud.flashDamage();
  }

  private stepKillcam(dt: number): void {
    this.killTimer += dt;
    const t = this.killTimer;
    const dur = this.killDuration;
    const v = this.killVariant;

    const snap = Math.min(1, t / 0.18);
    const fwdX = -Math.sin(this.killYaw);
    const fwdZ = -Math.cos(this.killYaw);

    const startD = v === "eyes" ? 2.3 : 2.7;
    const endD = v === "ambush" ? 1.9 : 1.75;
    const surge = Math.min(1, t / (dur * 0.75));
    const dist = startD + (endD - startD) * (1 - Math.pow(1 - surge, 2));

    const faceHeight = v === "ambush" ? 1.15 : 2.1;
    const targetFaceY = this.killAnchor.y + (v === "ambush" ? 0.02 : -0.02);
    this.smiley.group.position.set(
      this.killAnchor.x + fwdX * dist,
      targetFaceY - faceHeight,
      this.killAnchor.z + fwdZ * dist
    );
    this.smiley.group.rotation.y = Math.atan2(-fwdX, -fwdZ);
    this.smiley.poseKill(t, v);

    const shakeAmt = t > 0.15 ? 0.05 + 0.05 * Math.min(1, t / dur) : 0.01;
    const sx = (Math.sin(t * 83) * 0.6 + Math.sin(t * 131) * 0.4) * shakeAmt;
    const sy = (Math.sin(t * 97 + 0.7) * 0.6 + Math.sin(t * 61) * 0.4) * shakeAmt;
    const manic = t > 0.2 ? Math.sin(t * 43) * 0.12 + Math.sin(t * 29) * 0.05 : 0;

    this.camera.position.set(this.killAnchor.x + sx * 0.6, this.killAnchor.y + sy * 0.6, this.killAnchor.z);
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.y = this.killYaw + sx * 0.5;
    const faceY = this.smiley.group.position.y + faceHeight;
    const lookPitch = Math.atan2(faceY - this.killAnchor.y, dist);
    this.camera.rotation.x = this.killPitch + (lookPitch - this.killPitch) * snap + sy * 0.5;
    this.camera.rotation.z = manic + (v === "eyes" ? 0.25 * snap : 0);

    if (this.killLight) {
      const phase = Math.floor(t * 14) % 3;
      this.killLight.color.setHex(phase === 0 ? 0xffffff : 0xff1a1a);
      this.killLight.intensity = t < dur - 0.12 ? (phase === 2 ? 0.4 : 3.2) : 0;
    }
    const strobePhase = Math.floor(t * 12) % 4;
    if (t > dur - 0.1) this.hud.setKillStrobe("black");
    else this.hud.setKillStrobe(strobePhase === 0 ? "white" : strobePhase === 2 ? "red" : null);

    if (t >= dur) {
      const last = this.killLog[this.killLog.length - 1];
      if (last) last.ended = this.totalTime;
      this.hud.setKillStrobe(null);
      if (this.killLight) this.killLight.intensity = 0;
      this.camera.rotation.z = 0;
      this.smiley.clearKillPose();
      this.smiley.group.position.set(this.smiley.pos.x, 0, this.smiley.pos.z);
      this.endRun(this.killEnding);
    }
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
    const alive = state !== "defeated" && this.smiley.spawned;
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
    } else if (this.mode === "killcam") {
      this.stepKillcam(dt);
    }

    this.renderer.render(this.scene, this.camera);
  };
}
