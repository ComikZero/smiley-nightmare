import { GameStats, QualityLevel, WEAPONS, WeaponId } from "./types";

export class HudManager {
  private hudEl = document.getElementById("hud")!;
  private areaEl = document.getElementById("area-name")!;
  private hpBar = document.getElementById("hp-bar")!;
  private stamBar = document.getElementById("stam-bar")!;
  private smileyHpWrap = document.getElementById("smiley-hp-wrap")!;
  private smileyHpBar = document.getElementById("smiley-hp-bar")!;
  private clueCountEl = document.getElementById("clue-count")!;
  private clueDotsEl = document.getElementById("clue-dots")!;
  private promptEl = document.getElementById("interact-prompt")!;
  private toastFeed = document.getElementById("toast-feed")!;
  private weaponBar = document.getElementById("weapon-bar")!;
  private vignette = document.getElementById("vignette")!;
  private damageFlash = document.getElementById("damage-flash")!;
  private eyesOverlay = document.getElementById("eyes-closed-overlay")!;
  private eyesSub = document.getElementById("eyes-timer-text")!;
  private hidingOverlay = document.getElementById("hiding-overlay")!;
  private hidingLabel = document.getElementById("hiding-slit-label")!;
  private ambushOverlay = document.getElementById("ambush-overlay")!;
  private ambushFace = document.getElementById("ambush-face")!;
  private ambushCaption = document.getElementById("ambush-caption")!;
  private whisperBanner = document.getElementById("whisper-banner")!;
  private voiceSubtitle = document.getElementById("voice-subtitle")!;

  private titleScreen = document.getElementById("title-screen")!;
  private pauseScreen = document.getElementById("pause-screen")!;
  private endScreen = document.getElementById("end-screen")!;
  private endEyebrow = document.getElementById("end-eyebrow")!;
  private endTitle = document.getElementById("end-title")!;
  private endDesc = document.getElementById("end-desc")!;
  private endStats = document.getElementById("end-stats")!;

  public onSelectWeapon: ((id: WeaponId) => void) | null = null;

  constructor(_smileyDataUrl: string) {
    this.ambushFace.style.backgroundImage = `url(./smiley-face.png)`;
    this.renderClues(0, 4);
    this.renderWeapons([], null);
  }

  public showTitle(): void {
    this.titleScreen.classList.remove("hidden");
    this.pauseScreen.classList.add("hidden");
    this.endScreen.classList.add("hidden");
    this.hudEl.classList.add("hidden");
  }

  public showPlaying(): void {
    this.titleScreen.classList.add("hidden");
    this.pauseScreen.classList.add("hidden");
    this.endScreen.classList.add("hidden");
    this.hudEl.classList.remove("hidden");
  }

  public showPause(paused: boolean): void {
    this.pauseScreen.classList.toggle("hidden", !paused);
  }

  public setQualityButtons(q: QualityLevel): void {
    document.querySelectorAll<HTMLButtonElement>(".q-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.q === q);
    });
  }

  public updateStats(
    area: string,
    hp: number,
    stamina: number,
    smileyHp: number,
    smileyMaxHp: number,
    showSmileyBar: boolean,
    dread: boolean
  ): void {
    this.areaEl.textContent = area;
    this.hpBar.style.width = `${Math.max(0, Math.min(100, hp))}%`;
    this.stamBar.style.width = `${Math.max(0, Math.min(100, stamina))}%`;
    this.smileyHpWrap.classList.toggle("hidden", !showSmileyBar);
    this.smileyHpBar.style.width = `${Math.max(0, (smileyHp / smileyMaxHp) * 100)}%`;
    this.vignette.classList.toggle("dread", dread);
  }

  public renderClues(found: number, total: number): void {
    this.clueCountEl.textContent = `${found}/${total}`;
    this.clueDotsEl.innerHTML = "";
    for (let i = 0; i < total; i++) {
      const dot = document.createElement("div");
      dot.className = "clue-dot" + (i < found ? " found" : "");
      this.clueDotsEl.appendChild(dot);
    }
  }

  public renderWeapons(owned: WeaponId[], equipped: WeaponId | null): void {
    const order: WeaponId[] = ["dumbbell", "lantern", "wrench", "ironbar"];
    this.weaponBar.innerHTML = "";
    order.forEach((id, idx) => {
      const def = WEAPONS[id];
      const has = owned.includes(id);
      const slot = document.createElement("div");
      slot.className =
        "weapon-slot" +
        (equipped === id ? " equipped" : "") +
        (!has ? " locked" : "");
      slot.innerHTML = `<div class="weapon-key">[${idx + 1}]</div><div class="weapon-name">${
        has ? def.shortName : "???"
      }</div>`;
      if (has) {
        slot.addEventListener("click", () => this.onSelectWeapon?.(id));
      }
      this.weaponBar.appendChild(slot);
    });
  }

  public setPrompt(text: string | null): void {
    if (!text) {
      this.promptEl.classList.add("hidden");
    } else {
      this.promptEl.textContent = text;
      this.promptEl.classList.remove("hidden");
    }
  }

  public toast(text: string, danger = false): void {
    const el = document.createElement("div");
    el.className = "toast" + (danger ? " danger" : "");
    el.textContent = text;
    this.toastFeed.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  public flashDamage(): void {
    this.damageFlash.classList.add("active");
    setTimeout(() => this.damageFlash.classList.remove("active"), 180);
  }

  public setEyesClosed(closed: boolean, subText?: string): void {
    this.eyesOverlay.classList.toggle("active", closed);
    if (subText) this.eyesSub.textContent = subText;
  }

  public setHiding(hiding: boolean, spotLabel?: string): void {
    this.hidingOverlay.classList.toggle("active", hiding);
    if (spotLabel) {
      this.hidingLabel.textContent = `HIDING: ${spotLabel.toUpperCase()} — PRESS [E] / USE TO EXIT`;
    }
  }

  /** Subtle subtitle of Smiley's spoken "Open your eyes" line. */
  public showVoiceSubtitle(text: string | null): void {
    if (!this.voiceSubtitle) return;
    if (!text) {
      this.voiceSubtitle.classList.remove("active");
    } else {
      this.voiceSubtitle.textContent = text;
      this.voiceSubtitle.classList.add("active");
    }
  }

  private hideCue = document.getElementById("hiding-safety-cue");
  private eyesCue = document.getElementById("eyes-safety-cue");
  private watchReadout = document.getElementById("watch-readout");
  private watchCanvas = document.getElementById("watch-readout-canvas") as HTMLCanvasElement | null;
  private watchHint = document.getElementById("watch-readout-hint");
  private killStrobe = document.getElementById("kill-strobe");

  /** Safety cue while hiding: "danger" | "safe" | null. */
  public setHidingCue(kind: "danger" | "safe" | null, text = ""): void {
    this.applyCue(this.hideCue, kind, text);
  }

  /** Safety cue while eyes are closed. */
  public setEyesCue(kind: "danger" | "safe" | null, text = ""): void {
    this.applyCue(this.eyesCue, kind, text);
  }

  private applyCue(el: HTMLElement | null, kind: "danger" | "safe" | null, text: string): void {
    if (!el) return;
    el.classList.toggle("show", kind !== null);
    el.classList.toggle("danger", kind === "danger");
    el.classList.toggle("safe", kind === "safe");
    if (kind !== null && el.textContent !== text) el.textContent = text;
  }

  public setWatchRaised(raised: boolean, touch: boolean): void {
    this.watchReadout?.classList.toggle("raised", raised);
    document.getElementById("touch-btn-watch")?.classList.toggle("active", raised);
    if (this.watchHint) this.watchHint.textContent = touch ? "TAP WATCH TO LOWER" : "TAB / Q TO LOWER";
  }

  public getWatchCanvas(): HTMLCanvasElement | null {
    return this.watchCanvas;
  }

  public setKillStrobe(kind: "white" | "red" | "black" | null): void {
    const el = this.killStrobe;
    if (!el) return;
    el.classList.remove("white", "red", "black");
    if (kind) el.classList.add(kind);
  }

  public setWhisper(text: string | null): void {
    if (!text) {
      this.whisperBanner.classList.remove("active");
    } else {
      this.whisperBanner.textContent = text;
      this.whisperBanner.classList.add("active");
    }
  }

  public triggerAmbushOverlay(caption: string, durationMs = 950): void {
    this.ambushCaption.textContent = caption;
    this.ambushOverlay.classList.add("active");
    setTimeout(() => this.ambushOverlay.classList.remove("active"), durationMs);
  }

  public showEnding(stats: GameStats): void {
    this.hudEl.classList.add("hidden");
    this.pauseScreen.classList.add("hidden");
    this.setHiding(false);
    this.setEyesClosed(false);
    this.setWhisper(null);

    const mins = Math.floor(stats.elapsedSec / 60);
    const secs = Math.floor(stats.elapsedSec % 60);
    const timeStr = `${mins}m ${secs.toString().padStart(2, "0")}s`;

    if (stats.ending === "escape") {
      this.endEyebrow.textContent = "ESCAPE ENDING";
      this.endTitle.textContent = "YOU ESCAPED THE NIGHTMARE";
      this.endDesc.textContent =
        "With all four clues anchoring your memory, the Portal Hallway Rift held open long enough for you to leap safely back to the waking world—leaving Smiley's grin fading in the dark.";
    } else if (stats.ending === "confrontation") {
      this.endEyebrow.textContent = "CONFRONTATION ENDING";
      this.endTitle.textContent = "SMILEY BANISHED";
      this.endDesc.textContent =
        "Standing your ground with every improvised weapon you could find, you shattered Smiley's hold over the Nightmare Dimension. The hallway fractures and dissolves into morning light.";
    } else if (stats.ending === "fall") {
      this.endEyebrow.textContent = "LETHAL FALL";
      this.endTitle.textContent = "YOU FELL THROUGH THE RIFT";
      this.endDesc.textContent =
        "The broken hallway floor opened into another world—far, far below. Those holes may show home, but stepping into one is a fatal drop.";
    } else if (stats.ending === "ambush") {
      this.endEyebrow.textContent = "SPOTTED HIDING";
      this.endTitle.textContent = "HE WAS IN THERE WITH YOU";
      this.endDesc.textContent =
        "Smiley saw you duck into your hiding spot. Never hide while he has line-of-sight—break his view first.";
    } else if (stats.ending === "eyes") {
      this.endEyebrow.textContent = "OPENED YOUR EYES";
      this.endTitle.textContent = "YOU LOOKED AT HIM";
      this.endDesc.textContent =
        "When Smiley whispers 'Open your eyes,' hold Close Eyes and stay completely still until he passes.";
    } else {
      this.endEyebrow.textContent = "CAUGHT BY SMILEY";
      this.endTitle.textContent = "THE NIGHTMARE CLAIMED YOU";
      this.endDesc.textContent =
        "Smiley caught up to you in the dark. Use the Clinic barriers, stealth hiding spots, and improvised weapons to turn the tables.";
    }

    this.endStats.textContent = `Time: ${timeStr}  ·  Clues: ${stats.cluesFound}/4  ·  Weapons: ${stats.weaponsFound}/4  ·  Barriers Pushed: ${stats.barriersPushed}  ·  Smiley Hits: ${stats.smileyHits}`;
    this.endScreen.classList.remove("hidden");
  }
}
