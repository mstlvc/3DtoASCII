# Rendering and export

**Inputs** · Start in `renderer.ts` and use `types.ts` for the settings contract.

1. Trace source changes through `scene3d.ts` or `media.ts`.
2. Check glyphs in `charsets.ts`, colors in `palettes.ts` and frame encoding in `exporter.ts`.

**Output and check** · Use the cell-buffer decoder test in `../tests/engine.test.ts` to check row order, glyphs and colors against the fixture.
