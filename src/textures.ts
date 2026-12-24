import * as THREE from "three";

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  return [c, ctx];
}

function toTex(c: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface ProceduralTextures {
  woodFloor: THREE.CanvasTexture;
  houseWall: THREE.CanvasTexture;
  clinicWall: THREE.CanvasTexture;
  clinicFloor: THREE.CanvasTexture;
  catacombBrick: THREE.CanvasTexture;
  antiqueWall: THREE.CanvasTexture;
  orangeStripe: THREE.CanvasTexture;
  smileyFace: THREE.CanvasTexture;
  smileyDataUrl: string;
  portalSnow: THREE.CanvasTexture;
  portalForest: THREE.CanvasTexture;
  portalCity: THREE.CanvasTexture;
  portalBeach: THREE.CanvasTexture;
}

export function createProceduralTextures(): ProceduralTextures {
  // 1. Wood Floor
  const [woodC, wCtx] = makeCanvas(256, 256);
  wCtx.fillStyle = "#4b3626";
  wCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8; i++) {
    const y = i * 32;
    wCtx.fillStyle = i % 2 === 0 ? "#533c2a" : "#422e20";
    wCtx.fillRect(0, y, 256, 30);
    wCtx.fillStyle = "#261910";
    wCtx.fillRect(0, y + 30, 256, 2);
    wCtx.fillStyle = "rgba(0,0,0,0.12)";
    for (let g = 0; g < 6; g++) {
      wCtx.fillRect(0, y + 4 + g * 4, 256, 1);
    }
  }

  // 2. House Wallpaper
  const [hwC, hwCtx] = makeCanvas(256, 256);
  hwCtx.fillStyle = "#5c4d3e";
  hwCtx.fillRect(0, 0, 256, 256);
  hwCtx.fillStyle = "rgba(255,235,205,0.06)";
  for (let x = 0; x < 256; x += 24) {
    hwCtx.fillRect(x, 0, 8, 256);
  }
  hwCtx.fillStyle = "#2d2219";
  hwCtx.fillRect(0, 224, 256, 32);

  // 3. Clinic Pale Green Wall
  const [cwC, cwCtx] = makeCanvas(256, 256);
  cwCtx.fillStyle = "#6c8478";
  cwCtx.fillRect(0, 0, 256, 256);
  cwCtx.fillStyle = "#4a6156";
  cwCtx.fillRect(0, 150, 256, 106);
  cwCtx.fillStyle = "#31423a";
  cwCtx.fillRect(0, 146, 256, 6);
  for (let x = 0; x < 256; x += 32) {
    cwCtx.fillStyle = "rgba(0,0,0,0.08)";
    cwCtx.fillRect(x, 150, 2, 106);
  }

  // 4. Clinic Tile Floor
  const [cfC, cfCtx] = makeCanvas(256, 256);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      cfCtx.fillStyle = (x + y) % 2 === 0 ? "#82918a" : "#708079";
      cfCtx.fillRect(x * 64, y * 64, 64, 64);
      cfCtx.strokeStyle = "#4c5953";
      cfCtx.strokeRect(x * 64, y * 64, 64, 64);
    }
  }

  // 5. Catacomb Wet Brick
  const [cbC, cbCtx] = makeCanvas(256, 256);
  cbCtx.fillStyle = "#1c1a1c";
  cbCtx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 8; row++) {
    const offset = (row % 2) * 32;
    for (let col = -1; col < 5; col++) {
      const shade = 48 + ((row * 13 + col * 19) % 22);
      cbCtx.fillStyle = `rgb(${shade}, ${shade - 4}, ${shade - 6})`;
      cbCtx.fillRect(col * 64 + offset + 3, row * 32 + 3, 58, 26);
    }
  }

  // 6. Antique Shop Dark Wood Panel
  const [awC, awCtx] = makeCanvas(256, 256);
  awCtx.fillStyle = "#3a2520";
  awCtx.fillRect(0, 0, 256, 256);
  awCtx.strokeStyle = "#221310";
  awCtx.lineWidth = 4;
  awCtx.strokeRect(12, 12, 104, 232);
  awCtx.strokeRect(140, 12, 104, 232);

  // 7. Orange Safety Barrier Stripes
  const [osC, osCtx] = makeCanvas(256, 128);
  osCtx.fillStyle = "#f97316";
  osCtx.fillRect(0, 0, 256, 128);
  osCtx.fillStyle = "#f8fafc";
  for (let x = -128; x < 384; x += 64) {
    osCtx.beginPath();
    osCtx.moveTo(x, 0);
    osCtx.lineTo(x + 28, 0);
    osCtx.lineTo(x + 76, 128);
    osCtx.lineTo(x + 48, 128);
    osCtx.closePath();
    osCtx.fill();
  }

  // 8. Smiley Skull-Grin Face Texture (for 3D head + ambush overlay)
  const [smC, smCtx] = makeCanvas(512, 512);
  smCtx.fillStyle = "#0e0c10";
  smCtx.fillRect(0, 0, 512, 512);
  // Pale gaunt face
  const grad = smCtx.createRadialGradient(256, 240, 30, 256, 256, 220);
  grad.addColorStop(0, "#ede7dc");
  grad.addColorStop(0.75, "#cfc5b4");
  grad.addColorStop(1, "#2a2326");
  smCtx.fillStyle = grad;
  smCtx.beginPath();
  smCtx.ellipse(256, 256, 190, 225, 0, 0, Math.PI * 2);
  smCtx.fill();
  // Hollow black eye sockets with tiny pinprick pupils
  for (const ex of [180, 332]) {
    smCtx.fillStyle = "#050507";
    smCtx.beginPath();
    smCtx.ellipse(ex, 195, 42, 34, ex < 256 ? -0.15 : 0.15, 0, Math.PI * 2);
    smCtx.fill();
    smCtx.fillStyle = "#ff2e44";
    smCtx.beginPath();
    smCtx.arc(ex, 198, 6, 0, Math.PI * 2);
    smCtx.fill();
  }
  // Wide grotesque jagged grin
  smCtx.fillStyle = "#090406";
  smCtx.beginPath();
  smCtx.moveTo(100, 300);
  smCtx.quadraticCurveTo(256, 445, 412, 300);
  smCtx.quadraticCurveTo(256, 360, 100, 300);
  smCtx.fill();
  // Sharp teeth
  smCtx.fillStyle = "#f4efe4";
  for (let i = 0; i < 11; i++) {
    const t = i / 10;
    const tx = 122 + t * 268;
    const arch = Math.sin(t * Math.PI) * 58;
    smCtx.beginPath();
    smCtx.moveTo(tx - 10, 315 + arch * 0.45);
    smCtx.lineTo(tx, 348 + arch * 0.65);
    smCtx.lineTo(tx + 10, 315 + arch * 0.45);
    smCtx.closePath();
    smCtx.fill();
  }

  // 9. Portal Hole Miniature Worlds
  const makePortal = (theme: "snow" | "forest" | "city" | "beach"): THREE.CanvasTexture => {
    const [pc, pCtx] = makeCanvas(256, 256);
    if (theme === "snow") {
      const g = pCtx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, "#1d3557");
      g.addColorStop(0.55, "#8ecae6");
      g.addColorStop(1, "#e2f1f8");
      pCtx.fillStyle = g;
      pCtx.fillRect(0, 0, 256, 256);
      pCtx.fillStyle = "#f8fafc";
      pCtx.beginPath();
      pCtx.moveTo(0, 256); pCtx.lineTo(70, 90); pCtx.lineTo(140, 256);
      pCtx.moveTo(100, 256); pCtx.lineTo(185, 70); pCtx.lineTo(256, 256);
      pCtx.fill();
    } else if (theme === "forest") {
      const g = pCtx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, "#143628");
      g.addColorStop(1, "#2d6a4f");
      pCtx.fillStyle = g;
      pCtx.fillRect(0, 0, 256, 256);
      pCtx.fillStyle = "#38bdf8";
      pCtx.beginPath();
      pCtx.moveTo(110, 0); pCtx.quadraticCurveTo(155, 128, 95, 256);
      pCtx.lineTo(150, 256); pCtx.quadraticCurveTo(195, 128, 145, 0);
      pCtx.fill();
    } else if (theme === "city") {
      pCtx.fillStyle = "#111827";
      pCtx.fillRect(0, 0, 256, 256);
      pCtx.fillStyle = "#374151";
      pCtx.fillRect(96, 0, 64, 256);
      pCtx.fillStyle = "#facc15";
      for (let y = 12; y < 256; y += 36) pCtx.fillRect(125, y, 6, 18);
      for (let bx = 12; bx < 84; bx += 22) {
        pCtx.fillStyle = "#1f2937";
        pCtx.fillRect(bx, 30, 18, 190);
        pCtx.fillStyle = "#fef08a";
        for (let wy = 40; wy < 200; wy += 24) pCtx.fillRect(bx + 4, wy, 10, 8);
      }
      for (let bx = 172; bx < 244; bx += 22) {
        pCtx.fillStyle = "#1f2937";
        pCtx.fillRect(bx, 20, 18, 210);
        pCtx.fillStyle = "#93c5fd";
        for (let wy = 32; wy < 210; wy += 24) pCtx.fillRect(bx + 4, wy, 10, 8);
      }
    } else {
      const g = pCtx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, "#38bdf8");
      g.addColorStop(0.55, "#0284c7");
      g.addColorStop(0.7, "#fde68a");
      g.addColorStop(1, "#f59e0b");
      pCtx.fillStyle = g;
      pCtx.fillRect(0, 0, 256, 256);
      pCtx.fillStyle = "#fef9c3";
      pCtx.beginPath();
      pCtx.arc(195, 55, 24, 0, Math.PI * 2);
      pCtx.fill();
    }
    // Dark jagged rim vignette
    const rim = pCtx.createRadialGradient(128, 128, 65, 128, 128, 128);
    rim.addColorStop(0, "rgba(0,0,0,0)");
    rim.addColorStop(0.82, "rgba(0,0,0,0.35)");
    rim.addColorStop(1, "rgba(0,0,0,0.95)");
    pCtx.fillStyle = rim;
    pCtx.fillRect(0, 0, 256, 256);
    return toTex(pc, 1, 1);
  };

  return {
    woodFloor: toTex(woodC, 6, 6),
    houseWall: toTex(hwC, 4, 1),
    clinicWall: toTex(cwC, 4, 1),
    clinicFloor: toTex(cfC, 6, 6),
    catacombBrick: toTex(cbC, 4, 2),
    antiqueWall: toTex(awC, 4, 1),
    orangeStripe: toTex(osC, 1, 1),
    smileyFace: toTex(smC, 1, 1),
    smileyDataUrl: smC.toDataURL("image/png"),
    portalSnow: makePortal("snow"),
    portalForest: makePortal("forest"),
    portalCity: makePortal("city"),
    portalBeach: makePortal("beach"),
  };
}
