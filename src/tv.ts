// Android TV / Google TV + controller / remote menu navigation helpers.

/** True when running on an Android TV / Google TV style device (Leanback UA hints). */
export function isTvDevice(): boolean {
  const ua = navigator.userAgent || "";
  return /Android TV|GoogleTV|Google TV|SMART-?TV|SmartTV|BRAVIA|AFT[A-Z0-9]+|Chromecast|SHIELD|HbbTV|POV_TV|MIBOX|MiBOX|TV Stick|Fire TV/i.test(
    ua
  );
}

export interface MenuPadState {
  connected: boolean;
  confirm: boolean; // A / D-pad center
  start: boolean; // Start / Menu
  back: boolean; // B
  restart: boolean; // Y / Select
  up: boolean;
  down: boolean;
  anyActivity: boolean;
}

/** Reads menu-relevant gamepad buttons (standard mapping) with no edge detection. */
export function readMenuPad(): MenuPadState {
  const state: MenuPadState = {
    connected: false,
    confirm: false,
    start: false,
    back: false,
    restart: false,
    up: false,
    down: false,
    anyActivity: false,
  };
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i];
    if (!pad || !pad.connected) continue;
    state.connected = true;
    const p = (idx: number) => Boolean(pad.buttons[idx]?.pressed) || (pad.buttons[idx]?.value ?? 0) > 0.5;
    state.confirm = state.confirm || p(0);
    state.back = state.back || p(1);
    state.restart = state.restart || p(3) || p(8);
    state.start = state.start || p(9);
    state.up = state.up || p(12) || (pad.axes[1] ?? 0) < -0.6;
    state.down = state.down || p(13) || (pad.axes[1] ?? 0) > 0.6;
    const axisActive = pad.axes.some((a) => Math.abs(a) > 0.3);
    state.anyActivity =
      state.anyActivity || axisActive || pad.buttons.some((b) => b.pressed || b.value > 0.5);
  }
  return state;
}
