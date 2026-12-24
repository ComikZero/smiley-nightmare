# Smiley: Nightmare Dimension

A cross-platform **first-person 3D horror RPG** built with **TypeScript + Vite + Three.js**, packaged for **Windows 11** (Electron `.exe` with Keyboard+Mouse and Controller support) and **Android 7.0+** (Capacitor universal `.apk` with touch joysticks, Bluetooth/USB controller support, and low-overhead procedural WebGL).

## Features & Signature Smiley Mechanics
- **5 Interconnected 3D Areas:**
  1. **Family House (Bedroom & Living Room):** Warm lamp lighting, under-the-bed hiding spot, the **Mimic "little brother"** NPC, **Iron Dumbbell** (3D throwable projectile weapon), and **Clue 1 (Torn Family Photo)**.
  2. **Broken-Floor Portal Hallway (Central Hub):** Creaking wooden planks around glowing **interdimensional floor holes** showing miniature worlds below (snowy peaks, forest river, city street, sunny beach). Stepping into any hole causes a **lethal fall**! Collect all 4 Clues to stabilize the **Escape Rift** at the north end.
  3. **The Antique Shop:** Curio shelves, grandfather clock, swaying **indoor swing set**, cabinet hiding spot, **Salt Lantern** (expands light & burns/staggers Smiley), and **Clue 2 (Grandma's Watch)**.
  4. **The Clinic Waiting Room & Hallway:** Pale green hospital walls, dark doorway **furry-arm lunge trap**, **Heavy Clinic Wrench**, **Clue 3 (Clinic Chart)**, and **shifting orange safety barriers**—push one over to trip Smiley during a chase while another warps into place down the corridor.
  5. **The Candlelit Catacombs:** Wet brick arches, flickering candles, **collapsed brick crawlspace** hiding spot, **Clue 4 (Catacomb Sigil)**, and the **Warded Iron Bar**.
- **Spotted-Hiding Ambush:** Break line-of-sight before hiding! If Smiley sees you duck into a hiding spot, he ambushes you right inside it.
- **"Don't Open Your Eyes" Ambush:** When Smiley whispers *"Open your eyes. Open your eyes."*, hold **Close Eyes** and stay still until he passes.
- **Two Endings:** Escape Ending (collect all 4 Clues -> Escape Rift) and Confrontation Ending (defeat Smiley using improvised weapons).
- **Broad Android Compatibility (Android 7.0+ / `minSdkVersion 24`):** Procedural low-poly 3D geometry, canvas-generated textures, capped DPR, Low/Medium/High quality selector, and zero Vulkan requirement.

## Controls

| Action | Windows 11 (Keyboard + Mouse) | Controller (Win 11 & Android) | Android Touch |
|---|---|---|---|
| Move / Strafe | `W A S D` / Arrow Keys | Left Stick | Left Virtual Joystick |
| Camera Look | Mouse (Click for Pointer Lock or Drag) | Right Stick | Right Touch-Drag Zone |
| Sprint | `Shift` | `L3` / `LB` | Push Joystick to Outer Ring |
| Interact / Pick Up / Hide / Push Barrier | `E` | `A` / `X` | `USE / HIDE` Button |
| Attack / Throw Dumbbell | `Left Click` / `Space` | `RT` / `RB` | `ATTACK` Button |
| Hold Close Eyes | Hold `C` | Hold `LT` / `B` | Hold `HOLD EYES` Button |
| Switch Weapons | `1` – `4` | `Y` / D-Pad Left-Right | `WEAPON` Button |
| Mute Audio | `M` | — | `SFX` HUD Button |
| Pause / Quality Settings | `Esc` | `Start` | `MENU` HUD Button |

## Local Development

```bash
npm install
npm run dev
```

### Type-Check & Production Build
```bash
npx tsc --noEmit
npm run build
```

### Windows 11 Build (Local)
```bash
npm run electron:build:win
```

### Android Build (Local)
```bash
npm run android:init
npm run android:sync
cd android && ./gradlew assembleDebug
```

## Downloading Windows 11 (`.exe`) & Android (`.apk`) Builds from GitHub Actions
The ready-to-use GitHub Actions workflow is included at [`ci/build.yml`](ci/build.yml) (stored in `ci/` because the local `gh` token does not have the `workflow` OAuth scope). To enable automated Windows 11 `.exe` and Android `.apk` builds on GitHub:
- Copy/rename `ci/build.yml` to `.github/workflows/build.yml` in the GitHub web UI (or locally after running `gh auth refresh -s workflow`), then commit to `main`.
- Once enabled, every push to `main` (and manual **Run workflow** trigger) runs the build:
1. Open the **Actions** tab in this repository and select the latest **Build Cross-Platform Releases** run.
2. Under **Artifacts**, download:
   - `smiley-nightmare-windows11-x64` -> Windows 11 portable `.exe`
   - `smiley-nightmare-android-universal-apk` -> Android 7.0+ universal `.apk`
