import "./style.css";
import { SmileyGame } from "./game";

const canvas = document.getElementById("game-canvas") as HTMLCanvasElement | null;
if (canvas) {
  new SmileyGame(canvas);
}

// iOS Safari: block pinch-zoom and double-tap zoom gestures during play.
document.addEventListener("gesturestart", (e) => e.preventDefault(), { passive: false });
document.addEventListener("gesturechange", (e) => e.preventDefault(), { passive: false });
