import { isTvDevice } from "./tv";
export interface InputFrame {
  moveX: number; // -1 left .. +1 right
  moveZ: number; // -1 back .. +1 forward
  lookX: number; // yaw delta (radians)
  lookY: number; // pitch delta (radians)
  sprint: boolean;
  closeEyes: boolean;
  interactPressed: boolean;
  attackPressed: boolean;
  weaponSlotPressed: number | null; // 1..4
  weaponCyclePressed: number; // -1, 0, +1
  mutePressed: boolean;
  pausePressed: boolean;
  watchPressed: boolean;
}

export class InputManager {
  private keys = new Set<string>();
  private canvas: HTMLCanvasElement;
  private lookDeltaX = 0;
  private lookDeltaY = 0;
  private draggingMouse = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  private queuedInteract = false;
  private queuedAttack = false;
  private queuedSlot: number | null = null;
  private queuedCycle = 0;
  private queuedMute = false;
  private queuedPause = false;
  private queuedWatch = false;

  // Touch state
  private touchEnabled = false;
  public readonly isTv: boolean = false;
  private touchHiddenForController = false;
  private joyTouchId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyX = 0;
  private joyY = 0;
  private joySprint = false;
  private lookTouchId: number | null = null;
  private lastLookTouchX = 0;
  private lastLookTouchY = 0;
  private touchCloseEyes = false;

  // Gamepad previous button states for edge detection
  private prevPadButtons: boolean[] = [];

  public sensitivity = 1.0;
  public active = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.touchEnabled =
      window.matchMedia?.("(pointer: coarse)").matches ||
      "ontouchstart" in window ||
      navigator.maxTouchPoints > 0;
    // Android TV / Google TV: no touchscreen, play with a controller or remote.
    this.isTv = isTvDevice();
    if (this.isTv) this.touchEnabled = false;

    this.bindKeyboardMouse();
    this.bindTouch();
    this.syncTouchVisibility();
  }

  public isTouchEnabled(): boolean {
    return this.touchEnabled;
  }

  public setTouchEnabled(enabled: boolean): void {
    this.touchEnabled = enabled;
    this.syncTouchVisibility();
  }

  /** Hide on-screen touch controls while a controller / TV remote is being used. */
  public setTouchHiddenForController(hidden: boolean): void {
    if (this.touchHiddenForController === hidden) return;
    this.touchHiddenForController = hidden;
    this.syncTouchVisibility();
  }

  public queueInteract(): void {
    this.queuedInteract = true;
  }

  public clearQueuedPause(): void {
    this.queuedPause = false;
  }

  public toggleTouch(): boolean {
    this.touchEnabled = !this.touchEnabled;
    this.syncTouchVisibility();
    return this.touchEnabled;
  }

  public syncTouchVisibility(): void {
    const el = document.getElementById("touch-controls");
    const btn = document.getElementById("btn-touch-toggle");
    if (el)
      el.classList.toggle(
        "hidden",
        !this.touchEnabled || !this.active || this.touchHiddenForController || this.isTv
      );
    if (btn) btn.classList.toggle("active", this.touchEnabled);
  }

  public requestPointerLock(): void {
    if (this.touchEnabled) return;
    if (document.pointerLockElement !== this.canvas && this.canvas.requestPointerLock) {
      try {
        this.canvas.requestPointerLock();
      } catch {
        // Pointer lock may not be supported in some WebViews; click-drag fallback works automatically.
      }
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
  }

  private bindKeyboardMouse(): void {
    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      const code = e.code;
      this.keys.add(code);

      if (code === "Escape") {
        // Only queue a pause while actually playing; menus handle Escape themselves.
        if (this.active) this.queuedPause = true;
        return;
      }
      if (!this.active) return;

      if (code === "KeyE") this.queuedInteract = true;
      if (code === "Space") {
        e.preventDefault();
        this.queuedAttack = true;
      }
      if (code === "KeyM") this.queuedMute = true;
      if (code === "Digit1") this.queuedSlot = 1;
      if (code === "Digit2") this.queuedSlot = 2;
      if (code === "Digit3") this.queuedSlot = 3;
      if (code === "Digit4") this.queuedSlot = 4;
      // Heart-rate watch: Tab or Q (F also works). Tab is swallowed so focus never leaves the game.
      if (code === "Tab" || code === "KeyQ" || code === "KeyF") {
        if (code === "Tab") e.preventDefault();
        if (this.active) this.queuedWatch = true;
      }
    });

    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener("blur", () => {
      this.keys.clear();
      this.draggingMouse = false;
      this.touchCloseEyes = false;
      this.joyX = 0;
      this.joyY = 0;
      this.joySprint = false;
    });

    this.canvas.addEventListener("mousedown", (e) => {
      if (!this.active) return;
      if (e.button === 0) {
        if (document.pointerLockElement === this.canvas) {
          this.queuedAttack = true;
        } else {
          this.requestPointerLock();
          this.draggingMouse = true;
          this.lastMouseX = e.clientX;
          this.lastMouseY = e.clientY;
        }
      }
    });

    window.addEventListener("mouseup", () => {
      this.draggingMouse = false;
    });

    window.addEventListener("mousemove", (e) => {
      if (!this.active) return;
      if (document.pointerLockElement === this.canvas) {
        this.lookDeltaX += e.movementX * 0.0023 * this.sensitivity;
        this.lookDeltaY += e.movementY * 0.0023 * this.sensitivity;
      } else if (this.draggingMouse) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        this.lookDeltaX += dx * 0.0042 * this.sensitivity;
        this.lookDeltaY += dy * 0.0042 * this.sensitivity;
      }
    });
  }

  private bindTouch(): void {
    const joyZone = document.getElementById("touch-joystick-zone");
    const joyBase = document.getElementById("touch-joystick-base");
    const joyKnob = document.getElementById("touch-joystick-knob");
    const lookZone = document.getElementById("touch-look-zone");

    const maxR = 44;

    if (joyZone && joyBase && joyKnob) {
      joyZone.addEventListener(
        "touchstart",
        (e) => {
          if (!this.active) return;
          e.preventDefault();
          const t = e.changedTouches[0];
          if (!t || this.joyTouchId !== null) return;
          this.joyTouchId = t.identifier;
          const rect = joyBase.getBoundingClientRect();
          this.joyOriginX = rect.left + rect.width / 2;
          this.joyOriginY = rect.top + rect.height / 2;
          this.updateJoy(t.clientX, t.clientY, maxR, joyKnob);
        },
        { passive: false }
      );

      joyZone.addEventListener(
        "touchmove",
        (e) => {
          if (this.joyTouchId === null) return;
          e.preventDefault();
          for (let i = 0; i < e.changedTouches.length; i++) {
            const t = e.changedTouches[i];
            if (t.identifier === this.joyTouchId) {
              this.updateJoy(t.clientX, t.clientY, maxR, joyKnob);
            }
          }
        },
        { passive: false }
      );

      const endJoy = (e: TouchEvent) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === this.joyTouchId) {
            this.joyTouchId = null;
            this.joyX = 0;
            this.joyY = 0;
            this.joySprint = false;
            joyKnob.style.transform = "translate(0px, 0px)";
          }
        }
      };
      joyZone.addEventListener("touchend", endJoy);
      joyZone.addEventListener("touchcancel", endJoy);
    }

    if (lookZone) {
      lookZone.addEventListener(
        "touchstart",
        (e) => {
          if (!this.active) return;
          e.preventDefault();
          const t = e.changedTouches[0];
          if (!t || this.lookTouchId !== null) return;
          this.lookTouchId = t.identifier;
          this.lastLookTouchX = t.clientX;
          this.lastLookTouchY = t.clientY;
        },
        { passive: false }
      );

      lookZone.addEventListener(
        "touchmove",
        (e) => {
          if (this.lookTouchId === null) return;
          e.preventDefault();
          for (let i = 0; i < e.changedTouches.length; i++) {
            const t = e.changedTouches[i];
            if (t.identifier === this.lookTouchId) {
              const dx = t.clientX - this.lastLookTouchX;
              const dy = t.clientY - this.lastLookTouchY;
              this.lastLookTouchX = t.clientX;
              this.lastLookTouchY = t.clientY;
              this.lookDeltaX += dx * 0.0052 * this.sensitivity;
              this.lookDeltaY += dy * 0.0044 * this.sensitivity;
            }
          }
        },
        { passive: false }
      );

      const endLook = (e: TouchEvent) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === this.lookTouchId) {
            this.lookTouchId = null;
          }
        }
      };
      lookZone.addEventListener("touchend", endLook);
      lookZone.addEventListener("touchcancel", endLook);
    }

    const bindTap = (id: string, cb: () => void) => {
      const el = document.getElementById(id);
      if (!el) return;
      let lastTouchTap = 0;
      el.addEventListener(
        "touchstart",
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          lastTouchTap = performance.now();
          cb();
        },
        { passive: false }
      );
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        // Mobile browsers fire a synthetic click after touchstart; ignore it so one
        // tap = one action (otherwise USE/HIDE would hide and instantly un-hide).
        if (performance.now() - lastTouchTap < 800) return;
        cb();
      });
    };

    bindTap("touch-btn-interact", () => (this.queuedInteract = true));
    bindTap("touch-btn-attack", () => (this.queuedAttack = true));
    bindTap("touch-btn-weapon", () => (this.queuedCycle = 1));
    bindTap("touch-btn-watch", () => (this.queuedWatch = true));

    const eyesBtn = document.getElementById("touch-btn-eyes");
    if (eyesBtn) {
      const down = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.touchCloseEyes = true;
        eyesBtn.classList.add("pressed");
      };
      const up = (e: Event) => {
        e.preventDefault();
        this.touchCloseEyes = false;
        eyesBtn.classList.remove("pressed");
      };
      eyesBtn.addEventListener("touchstart", down, { passive: false });
      eyesBtn.addEventListener("touchend", up, { passive: false });
      eyesBtn.addEventListener("touchcancel", up, { passive: false });
      eyesBtn.addEventListener("mousedown", down);
      window.addEventListener("mouseup", () => {
        if (this.touchCloseEyes) {
          this.touchCloseEyes = false;
          eyesBtn.classList.remove("pressed");
        }
      });
    }
  }

  private updateJoy(cx: number, cy: number, maxR: number, knob: HTMLElement): void {
    const dx = cx - this.joyOriginX;
    const dy = cy - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxR);
    const angle = Math.atan2(dy, dx);
    const nx = Math.cos(angle) * clamped;
    const ny = Math.sin(angle) * clamped;
    knob.style.transform = `translate(${nx}px, ${ny}px)`;
    this.joyX = nx / maxR;
    this.joyY = -ny / maxR; // forward is +1
    this.joySprint = dist >= maxR * 0.82;
  }

  public poll(dt: number): InputFrame {
    let moveX = 0;
    let moveZ = 0;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) moveZ += 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) moveZ -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) moveX += 1;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) moveX -= 1;

    let sprint = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.joySprint;
    let closeEyes = this.keys.has("KeyC") || this.touchCloseEyes;

    if (Math.abs(this.joyX) > 0.08 || Math.abs(this.joyY) > 0.08) {
      moveX += this.joyX;
      moveZ += this.joyY;
    }

    let lookX = this.lookDeltaX;
    let lookY = this.lookDeltaY;
    this.lookDeltaX = 0;
    this.lookDeltaY = 0;

    let interactPressed = this.queuedInteract;
    let attackPressed = this.queuedAttack;
    const weaponSlotPressed = this.queuedSlot;
    let weaponCyclePressed = this.queuedCycle;
    const mutePressed = this.queuedMute;
    let pausePressed = this.queuedPause;
    const watchPressed = this.queuedWatch;

    this.queuedInteract = false;
    this.queuedAttack = false;
    this.queuedSlot = null;
    this.queuedCycle = 0;
    this.queuedMute = false;
    this.queuedPause = false;
    this.queuedWatch = false;

    // Gamepad API (Windows 11 Xbox/PS/USB + Android Bluetooth/USB controllers)
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads.find((p) => p && p.connected);
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84);
      const lx = dz(pad.axes[0] ?? 0);
      const ly = dz(pad.axes[1] ?? 0);
      const rx = dz(pad.axes[2] ?? 0);
      const ry = dz(pad.axes[3] ?? 0);

      if (Math.abs(lx) > 0 || Math.abs(ly) > 0) {
        moveX += lx;
        moveZ += -ly;
      }
      if (Math.abs(rx) > 0 || Math.abs(ry) > 0) {
        lookX += rx * 2.4 * this.sensitivity * dt;
        lookY += ry * 1.9 * this.sensitivity * dt;
      }

      const pressed = (idx: number) => Boolean(pad.buttons[idx]?.pressed);
      const justPressed = (idx: number) => pressed(idx) && !this.prevPadButtons[idx];

      if (pressed(4) || pressed(10)) sprint = true; // LB or L3
      if (pressed(6) || pressed(1)) closeEyes = true; // LT or B
      if (justPressed(0) || justPressed(2)) interactPressed = true; // A or X
      if (justPressed(5) || justPressed(7)) attackPressed = true; // RB or RT
      if (justPressed(3) || justPressed(15)) weaponCyclePressed = 1; // Y or D-Pad Right
      if (justPressed(14)) weaponCyclePressed = -1; // D-Pad Left
      if (justPressed(9)) pausePressed = true; // Start
      if (justPressed(8)) this.queuedWatch = true; // Select / Back / View: heart-rate watch

      this.prevPadButtons = pad.buttons.map((b) => Boolean(b.pressed));
    }

    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }

    return {
      moveX,
      moveZ,
      lookX,
      lookY,
      sprint,
      closeEyes,
      interactPressed,
      attackPressed,
      weaponSlotPressed,
      weaponCyclePressed,
      mutePressed,
      pausePressed,
      watchPressed,
    };
  }
}
