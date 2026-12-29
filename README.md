<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg" />
    <img src="docs/logo-light.svg" width="84" height="84" alt="Model2ASCII logo" />
  </picture>
  <h1>Model2ASCII</h1>
  <p><b>Real-time WebGL2 ASCII &amp; Unicode studio for 3D models, images, videos and webcams</b></p>
  <p>Two-pass GPU glyph, DoG edge, 2×4 Braille, Chafa quadrant and Matrix rendering in your browser.<br/>Zero uploads, zero accounts, zero telemetry.</p>

  <a href="https://model2ascii-website.vercel.app/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=600&size=15&pause=1000&color=38BDF8&center=true&vCenter=true&width=620&lines=6D+Shape+%2B+Measured+Density+LUT+Matching;Two-Scale+DoG+%2B+Sobel+Directional+Edges;Chafa+2x2+Quadrants+%26+2x4+Unicode+Braille;1%3A1+GPU+Export+%E2%80%A2+TXT+%E2%80%A2+ANSI+%E2%80%A2+SVG+%E2%80%A2+HTML+%E2%80%A2+PNG+%E2%80%A2+WebM;3D+(.glb%2F.gltf%2F.obj%2F.stl)+%E2%80%A2+Video+%E2%80%A2+Webcam+%E2%80%A2+Paste;100%25+Client-Side+%E2%80%A2+WebGL2+%E2%80%A2+Zero+Uploads" />
      <img src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=600&size=15&pause=1000&color=0284C7&center=true&vCenter=true&width=620&lines=6D+Shape+%2B+Measured+Density+LUT+Matching;Two-Scale+DoG+%2B+Sobel+Directional+Edges;Chafa+2x2+Quadrants+%26+2x4+Unicode+Braille;1%3A1+GPU+Export+%E2%80%A2+TXT+%E2%80%A2+ANSI+%E2%80%A2+SVG+%E2%80%A2+HTML+%E2%80%A2+PNG+%E2%80%A2+WebM;3D+(.glb%2F.gltf%2F.obj%2F.stl)+%E2%80%A2+Video+%E2%80%A2+Webcam+%E2%80%A2+Paste;100%25+Client-Side+%E2%80%A2+WebGL2+%E2%80%A2+Zero+Uploads" alt="Model2ASCII capabilities" />
    </picture>
  </a>

  <br/><br/>

  <p>
    <a href="https://model2ascii-website.vercel.app/"><img src="https://img.shields.io/badge/Live_Demo-model2ascii-38BDF8?style=flat-square&logo=vercel&logoColor=white" alt="Live Demo" /></a>
    <a href="https://github.com/mstlvc/3DtoASCII/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mstlvc/3DtoASCII/ci.yml?style=flat-square&label=CI" alt="CI status" /></a>
    <img src="https://img.shields.io/badge/WebGL2-GLSL-0A0C12?style=flat-square&logo=webgl&logoColor=990000" alt="WebGL2 GLSL" />
    <img src="https://img.shields.io/badge/Three.js-r160-049EF4?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js" />
    <img src="https://img.shields.io/badge/React-19-20232A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript strict" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT License" /></a>
  </p>

  <br/>

  <a href="https://model2ascii-website.vercel.app/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-dark.png" />
      <img src="docs/screenshots/hero-light.png" width="840" alt="Model2ASCII studio interface" />
    </picture>
  </a>
</div>

<br/>

Drop a 3D model, image, video or webcam feed and turn it into ASCII, Unicode blocks, Braille or Matrix rain in real time — then export the exact frame to text, ANSI, vector, HTML, PNG or video.

- **Two-pass authoritative GPU grid:** Pass 1 fills `cols × rows` cell buffers (`HalfFloatType` → ACES Filmic → sRGB for 3D). Pass 2 composites the viewport at full resolution, and every exporter reads those exact same buffers for 1:1 parity.
- **Six render modes:** `Shape` (hybrid 6D staggered-circle vectors + font-measured density LUT), `Edge` (two-scale DoG + Sobel contours), `Braille` (aspect-corrected 2×4 dots), `Blocks` (Chafa-style 2×2 dual-color quadrants), `Classic`, and `Matrix` (subject-gated Katakana rain).
- **Seven deterministic presets & nine palettes:** `Prism`, `Edge`, `Braille`, `Chafa`, `VT100`, `Matrix`, and `Ink` reset tone and effect sliders cleanly across dark and `Paper` light themes.
- **Local-first media & 3D:** supports `.glb`, `.gltf`, `.obj`, `.stl`, images (`PNG`, `JPG`, `WebP`, `GIF`, `AVIF`, `SVG`), videos (`MP4`, `WebM`, `MOV`, `OGG`), `Ctrl+V` paste, and live webcam. External network/relative dependencies in dropped `.glb`/`.gltf` files are blocked.
- **Interactive source/ASCII split & responsive UI:** drag the split divider, focus-accessible keyboard controls, `prefers-reduced-motion` support, and a compact mobile portrait drawer.

## Screenshots

<div align="center">
  <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/demo-chafa-knot.gif" alt="Spinning torus knot rendered live in Chafa 2x2 quadrant blocks" width="660" />
</div>

<br/>

| | |
|---|---|
| ![Chafa 2×2 Blocks](docs/screenshots/mode-chafa-knot.png) | ![DoG and Sobel Edge](docs/screenshots/mode-edge.png) |
| **Chafa 2×2 Blocks** — split preview on torus knot | **DoG + Sobel Edge** — directional contour glyphs in `Synth` |
| ![Braille 2×4 Halftone](docs/screenshots/mode-braille.png) | ![Matrix Rain](docs/screenshots/mode-matrix-gyro.png) |
| **Braille 2×4** — halftone dots in `Orchid` | **Matrix** — Katakana rain locked to 3D silhouette |
| ![Woodcut Ink on Paper](docs/screenshots/mode-ink.png) | ![VT100 Amber CRT](docs/screenshots/mode-vt100.png) |
| **Ink (Paper)** — light canvas etching with alpha | **VT100** — amber phosphor `Dense 70` terminal look |

<details>
<summary>Mobile portrait layout (390×844)</summary>
<br/>
<p align="center">
  <img src="docs/screenshots/mobile-panel.png" width="300" alt="Model2ASCII mobile portrait inspector drawer" />
</p>
</details>

## Exports

| Format | Output | Notes |
|---|---|---|
| **TXT / Copy TXT** | Plain text grid | Full resolution; strips ASCII/C1/bidi/noncharacter code points |
| **.ANS / Copy ANSI** | 24-bit True Color (`38;2` / `48;2`) | Explicit palette background so light (`Paper`) and dark themes match any terminal |
| **SVG** | Crisp vector artwork | Exact cell aspect ratio; `<rect>` quadrants, `<circle>` Braille dots, run-length text |
| **HTML** | Self-contained page | Run-length `<span>` grouping, `font-variant-ligatures: none`, fixed `1ch` wide-glyph boxes |
| **PNG** | Viewport snapshot | Exact canvas pixels including split divider, glow, smoke, and `tEXt` credit for `head.glb` |
| **Video** | `.webm` / `.mp4` / `.mkv` | `MediaRecorder` canvas capture with size-locked resize handling and EBML duration patching |

> Split comparison applies to the live preview, PNG capture, and video recording. Text exports convert the full frame.

## Shortcuts

Focus the canvas viewport for single-key shortcuts (`Ctrl+V` works anywhere):

| Key | Action |
|---|---|
| `1`–`6` | Switch render mode (`Shape`, `Edge`, `Braille`, `Blocks`, `Classic`, `Matrix`) |
| `Space` | Pause / resume 3D motion, video playback, or live webcam |
| `H` | Hide / show studio UI chrome (keeps `Show UI` and `Stop Cam` recovery controls) |
| `R` | Reset 3D camera |
| `Arrows` / `+` / `-` | Orbit and zoom the active 3D model |
| `Ctrl+V` | Paste an image from clipboard |

## Development

```sh
npm install
npm run dev        # http://127.0.0.1:8080/
```

Checks and production build:

```sh
npm run typecheck  # strict TS check for app, engine, and tests
npm test           # esbuild-bundled Node unit tests (14 suites)
npm run build      # outputs dist/
```

## How it works

**Pass 1 (`CELL_FRAG`)** samples either the 3D scene (`srcRT`, half-float with ACES Filmic tone mapping when supported) or the active image/video/webcam texture (`mediaTex`) into three `cols × rows` render targets: `cellMetaRT` (glyph/mask index + mode kind), `cellFgRT` (foreground color), and `cellBgRT` (background tint / Chafa secondary fit).

**Glyph & edge matching (`src/engine/charsets.ts`)** builds a padded font atlas plus two lookup rows packed into `shapeDataTex`: 6D staggered-circle coverage vectors for directional edge contours and a measured ink-coverage rank LUT so smooth gradients never band regardless of charset order.

**Pass 2 (`COMPOSITE_FRAG`)** renders the crisp full-resolution ASCII grid, optional smoke aura, glow, scanlines, and live source/ASCII split comparison, while `frameFromCellBuffers` in `src/engine/exporter.ts` reads the exact Pass 1 buffers for structured exports.

**Async & resource lifecycle (`scene3d.ts`, `media.ts`, `renderer.ts`)** guards concurrent loads with cancellation tokens and `AbortController`s, blocks external/relative URLs in dropped `.glb`/`.gltf` files, preserves the current scene on empty geometry or zero-dimension images, cancels Three.js `VideoTexture` `requestVideoFrameCallback` loops on disposal, and restores `head.glb` cleanly if a startup drop fails.

## Project layout

```text
public/
  head.glb                   bundled default bust (CC BY 4.0)
  THIRD_PARTY_NOTICES.txt    MIT, BSD-style & CC BY 4.0 notices
src/
  components/StudioApp.tsx   studio chrome, presets, split handle, drag-drop, exports
  engine/
    renderer.ts              two-pass WebGL2/GLSL pipeline & context recovery
    charsets.ts              sanitization, padded glyph atlas, 6D shape vectors & LUT
    palettes.ts              3- and 4-stop GPU ramps & Paper light theme
    scene3d.ts               Three.js rigs, procedural shapes, safe model loader & disposal
    media.ts                 image, video & webcam lifecycle with stale-request abort
    exporter.ts              GPU buffer decoder, TXT/ANSI/SVG/HTML, PNG tEXt, CanvasRecorder
    types.ts                 settings, deterministic presets & grid metadata
  index.css                  studio theme tokens, responsive bottom sheet & accessibility
tests/
  engine.test.ts             charsets, palettes, exporters, SVG scaling, media/recorder races
docs/
  logo-{dark,light}.svg      adaptive header marks
  screenshots/               README gallery captures
```

## Replacing the Default 3D Model

Drag and drop a `.glb`, `.gltf`, `.obj`, or `.stl` onto the browser window. Only the bundled `public/head.glb` receives automatic attribution in SVG/HTML comments, PNG `Copyright` metadata, and TXT/ANSI/video export notices. If you replace `public/head.glb`, update `HEAD_CREDIT` in `src/engine/renderer.ts` and the inspector/notice references.

## Credits and licences

Source code is licensed under the [MIT License](LICENSE) — Copyright © 2026 mstlvc.

- **Bundled 3D asset (`public/head.glb`):** [*Sci Fi Head Low Poly*](https://sketchfab.com/3d-models/sci-fi-head-low-poly-e472fa3f74cf4ccf9266687b376c1789) by [Payam Tavakoli](https://sketchfab.com/payamtavakoli), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (normalized, centered, and re-lit at runtime).
- **Rendering techniques:** [Alex Harri](https://alexharri.com/blog/ascii-rendering) (6D shape matching), [AcerolaFX](https://github.com/GarrettGunnell/AcerolaFX) (DoG + Sobel directional edges), [Chafa](https://github.com/hpjansson/chafa) (2×2 dual-color quadrants), and [ascii-image-converter](https://github.com/TheZoraiz/ascii-image-converter) / [ascii-cam](https://github.com/Noontech-ops/ascii-cam).
- **Runtime & shader notices:** `three`, `react`, `react-dom`, `scheduler`, `ashima/webgl-noise`, `hash12`, `ign`, and `selfshadow/ltc_code` ACES fit — see [THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt) (also served at `/THIRD_PARTY_NOTICES.txt`).
