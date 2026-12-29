# Model2ASCII

Real-time WebGL2 ASCII & Unicode studio for **3D models, images, videos, and live webcams** — running 100% client-side with zero uploads.

[**Live Demo**](https://model2ascii-website.vercel.app/) · [**Report Bug**](https://github.com/mstlvc/3DtoASCII/issues) · [CI](https://github.com/mstlvc/3DtoASCII/actions/workflows/ci.yml)

<p align="center">
  <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/studio-hero.png" alt="Model2ASCII studio interface rendering a 3D bust in Prism 6D hybrid ASCII mode" width="900" />
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/demo-chafa-knot.gif" alt="Animated spinning torus knot rendered in real-time Chafa 2x2 quadrant blocks" width="640" />
</p>

---

## Mode Gallery

| Chafa 2×2 Blocks | Braille 2×4 Halftone | DoG + Sobel Edge (Synth) |
| :---: | :---: | :---: |
| <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/mode-chafa-knot.png" alt="Chafa 2x2 quadrant torus knot" width="300" /> | <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/mode-braille.png" alt="Braille 2x4 halftone bust in Orchid palette" width="300" /> | <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/mode-edge.png" alt="DoG and Sobel directional edge bust in Synth palette" width="300" /> |
| **Matrix Rain (Gyro)** | **Woodcut Ink (Paper)** | **VT100 Amber CRT** |
| <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/mode-matrix-gyro.png" alt="Matrix Katakana rain gyroscope" width="300" /> | <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/mode-ink.png" alt="Ink etching bust on cream paper" width="300" /> | <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/mode-vt100.png" alt="Classic amber VT100 terminal bust" width="300" /> |

<p align="center">
  <img src="https://raw.githubusercontent.com/mstlvc/pr-assets/main/model2ascii/split-compare.png" alt="Interactive source versus live ASCII split comparison" width="820" />
</p>

---

## Why v2.1 Is Different

- **Two-pass authoritative GPU cell grid:** Pass 1 converts source media into compact `cols × rows` glyph/color buffers (`HalfFloatType` → ACES Filmic → sRGB for 3D models). Pass 2 composites the screen at full resolution, and TXT/ANSI/SVG/HTML exporters read those exact same GPU buffers for 1:1 grid parity without column caps.
- **Hybrid 6D shape + density LUT (`Shape`):** High-contrast edges match staggered 2×3 circle vectors for directional contours (`/`, `\`, `|`, `-`, `(`, `)`, `_`, `^`), while smooth gradients index a measured ink-coverage rank LUT built directly from the loaded font (preventing `$`/`I`/`@` banding even on unsorted custom charsets).
- **Six real-time render modes:** `Shape`, `Edge` (two-scale DoG + Sobel direction), `Braille` (aspect-corrected 2×4 Unicode dots), `Blocks` (Chafa-style 2×2 quadrants with dual best-fit fg/bg colors), `Classic` (density-ranked ramp), and `Matrix` (Katakana rain with subject-locked silhouette on both dark and Paper themes).
- **Nine calibrated palettes:** `True Color`, `Ice`, `Orchid`, `Phosphor`, `Amber`, `Synth`, `Thermal`, `Noir`, and light-theme `Paper` (exact 3- and 4-stop GPU interpolation — no washed-out midpoints).
- **Local-first media & 3D pipeline:** Drop `.glb`, `.gltf`, `.obj`, `.stl`, images (`PNG`, `JPG`, `WebP`, `GIF`, `AVIF`, `SVG`), or videos (`MP4`, `WebM`, `MOV`, `OGG`), paste screenshots with `Ctrl+V`, or toggle your live webcam. Transparent PNGs and `Paper` 3D renders preserve alpha cleanly, and external URLs inside dropped `.glb`/`.gltf` files are blocked.
- **Seven deterministic studio presets:** `Prism`, `Edge`, `Braille`, `Chafa`, `VT100`, `Matrix`, and `Ink` reset tone/effect parameters cleanly so output never depends on prior tweaks.

## Exports

| Format | Notes |
| --- | --- |
| **TXT / Copy TXT** | Full grid resolution, ASCII/C1 control characters stripped |
| **.ANS / Copy ANSI** | 24-bit True Color (`38;2` / `48;2`); emits explicit background on light themes like `Paper` |
| **SVG** | Matches live cell aspect ratio; geometric `<rect>` quadrants & `<circle>` Braille dots (no tofu boxes), run-length grouped full blocks, code-point accurate text runs |
| **HTML** | Self-contained viewer with run-length `<span>` grouping and `font-variant-ligatures: none` |
| **PNG** | Exact viewport capture including split comparison divider, glow, smoke, and scanlines |
| **Video** | Live canvas recording (`MediaRecorder` — `.webm` / `.mp4` / `.mkv` depending on browser codec support) |

*Split comparison applies to live preview, PNG capture, and Video recording; structured text exports convert the full frame. HTML viewers depend on local monospace metrics (wide CJK/emoji cells are fixed to `1ch` to avoid shifting later columns) — use SVG or PNG for exact pixel geometry.*

## Keyboard Shortcuts

Click or focus the canvas viewport to enable single-key shortcuts (`Ctrl+V` works anywhere):

| Key | Action |
| --- | --- |
| `1`–`6` | Switch render mode (`Shape`, `Edge`, `Braille`, `Blocks`, `Classic`, `Matrix`) |
| `Space` | Pause / resume animation & video |
| `H` | Hide / show studio UI chrome (keeps `Show UI` and `Stop Cam` recovery chips) |
| `R` | Reset 3D camera |
| `Arrow keys` / `+` / `-` | Orbit and zoom the 3D model when viewport is focused |
| `Ctrl+V` | Paste an image from clipboard |

## Local Development

```sh
npm install
npm run dev        # http://127.0.0.1:8080/
```

Checks and production build:

```sh
npm run typecheck  # strict TS check for app, engine, and tests
npm test           # esbuild-bundled Node unit tests
npm run build      # outputs dist/
```

## Replacing the Default 3D Model

Place an embedded `.glb` file at `public/head.glb` and reload — or simply drag and drop any `.glb`, `.obj`, or `.stl` directly onto the browser window.

## Project Structure

- `src/components/StudioApp.tsx` — Studio chrome, presets, split handle, drag-and-drop, keyboard shortcuts, export controls
- `src/engine/renderer.ts` — Two-pass WebGL2/GLSL ASCII conversion & composite pipeline
- `src/engine/charsets.ts` — Charset sanitization, padded glyph atlas, 6D shape vectors & density LUT
- `src/engine/palettes.ts` — Exact 3/4-stop color ramps & light/dark theme metadata
- `src/engine/scene3d.ts` — Three.js scene, 5 lighting rigs, procedural models, safe model loader & disposal
- `src/engine/media.ts` — Image, video, and webcam lifecycle with stale-request cancellation
- `src/engine/exporter.ts` — GPU buffer decoder, TXT/ANSI/SVG/HTML exporters, and `CanvasRecorder`
- `tests/engine.test.ts` — Unit tests covering charsets, palettes, exporters, media races, and recorder errors

## Credits & Inspirations

Rendering techniques adapted from the open-source ASCII/graphics community:
- [Alex Harri — ASCII rendering](https://alexharri.com/blog/ascii-rendering) (6D staggered-circle shape matching)
- [Acerola — AcerolaFX](https://github.com/GarrettGunnell/AcerolaFX) (Difference-of-Gaussians + directional edge contours)
- [Chafa](https://github.com/hpjansson/chafa) (dual-color 2×2 quadrant block rendering)
- [ascii-image-converter](https://github.com/TheZoraiz/ascii-image-converter) & [ascii-cam](https://github.com/Noontech-ops/ascii-cam) (Braille & real-time camera UX)

## License

- Source code: [MIT License](./LICENSE) — Copyright © 2026 mstlvc
- Bundled 3D asset `public/head.glb`: [*Sci Fi Head Low Poly*](https://sketchfab.com/3d-models/sci-fi-head-low-poly-e472fa3f74cf4ccf9266687b376c1789) by [Payam Tavakoli](https://sketchfab.com/payamtavakoli), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (normalized and re-lit at runtime).
- Third-party shader notices (`ashima/webgl-noise`, `three.js` r160 ACES adaptation): [THIRD_PARTY_NOTICES.txt](./public/THIRD_PARTY_NOTICES.txt) (also bundled at `/THIRD_PARTY_NOTICES.txt`).
