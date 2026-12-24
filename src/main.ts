import "./style.css";
import { SmileyGame } from "./game";

const canvas = document.getElementById("game-canvas") as HTMLCanvasElement | null;
if (canvas) {
  new SmileyGame(canvas);
}
