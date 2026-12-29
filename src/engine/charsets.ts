import type { CharsetId } from "./types";

export const MAX_GLYPHS = 96;

export const CHARSETS: Record<Exclude<CharsetId, "custom">, { label: string; chars: string }> = {
  // Balanced structural ramp including directional strokes & curves for 6D shape matching.
  standard: {
    label: "Structural",
    chars: " .'`^,:;-_~!/\\|()<>[]{}rsvxctz7JLT1I?+*=235aeknuoyw4698bdgpqhSXZ&%$#BWM@",
  },
  dense: {
    label: "Dense 70",
    chars: " .'`^\",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  },
  blocks: { label: "Shade", chars: " ░▒▓█" },
  hex: { label: "Hex", chars: " .0123456789ABCDEF" },
  binary: { label: "Binary", chars: " 01" },
  katakana: { label: "Katakana", chars: " ･ｦｱｳｴｵｶｷｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ01" },
  dots: { label: "Dots", chars: " ·•●@" },
};

// Standard 2x2 Unicode quadrant blocks indexed by bitmask:
// bit 0 = TL, bit 1 = TR, bit 2 = BL, bit 3 = BR.
export const QUADRANT_CHARS = [
  " ", "▘", "▝", "▀",
  "▖", "▌", "▞", "▛",
  "▗", "▚", "▐", "▜",
  "▄", "▙", "▟", "█",
] as const;

export const EDGE_CHARS = ["|", "/", "-", "\\"] as const;

// Staggered 2x3 sampling circle positions in normalized cell space [0,1]x[0,1] (origin top-left).
const STAGGERED_6D_CIRCLES: ReadonlyArray<{ x: number; y: number; r: number }> = [
  { x: 0.28, y: 0.24, r: 0.24 },
  { x: 0.72, y: 0.16, r: 0.24 },
  { x: 0.28, y: 0.54, r: 0.24 },
  { x: 0.72, y: 0.46, r: 0.24 },
  { x: 0.28, y: 0.84, r: 0.24 },
  { x: 0.72, y: 0.76, r: 0.24 },
];

export type Vec6 = [number, number, number, number, number, number];

interface GlyphMetric {
  vec: Vec6;
}

export const ATLAS_CELL_W = 24;
export const ATLAS_CELL_H = 36;
export const ATLAS_PAD = 4;

const UNSAFE_GLYPH_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u;

export function isSafeGlyphCodePoint(code: number): boolean {
  if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return false;
  if ((code & 0xffff) >= 0xfffe) return false;
  return !UNSAFE_GLYPH_RE.test(String.fromCodePoint(code));
}

/**
 * Strip ASCII/C1 control, bidi/zero-width format, surrogate, and XML-illegal noncharacter code points
 * (prevents ANSI escape injection and broken SVG XML), deduplicate preserving order, force space to
 * index 0, and cap at MAX_GLYPHS so GPU and CPU exporters share the exact same bounded alphabet.
 */
export function resolveCharset(id: CharsetId, customChars: string): string {
  const raw = id === "custom" ? customChars : CHARSETS[id].chars;
  const deduped: string[] = [];
  for (const ch of Array.from(raw)) {
    const code = ch.codePointAt(0) ?? 0;
    if (!isSafeGlyphCodePoint(code)) continue;
    if (ch === " ") continue;
    if (!deduped.includes(ch)) {
      deduped.push(ch);
      if (deduped.length >= MAX_GLYPHS - 1) break;
    }
  }
  if (deduped.length === 0) {
    return " .:-=+*#%@";
  }
  return " " + deduped.join("");
}

export function brailleCharFromMask(mask: number): string {
  return String.fromCharCode(0x2800 + (mask & 0xff));
}

export function quadrantCharFromMask(mask: number): string {
  return QUADRANT_CHARS[mask & 0x0f];
}

/**
 * Build a padded, clipped glyph atlas texture canvas, normalized 6D shape vectors,
 * and a measured ink-coverage rank LUT (space stays rank 0).
 */
export function buildGlyphAtlasAndLookup(
  chars: string,
  cellW = ATLAS_CELL_W,
  cellH = ATLAS_CELL_H,
  pad = ATLAS_PAD,
  fontFamily = '"JetBrains Mono", "Cascadia Mono", "Consolas", monospace',
  computeMetrics = true
): {
  canvas: HTMLCanvasElement;
  charList: string[];
  densityOrder: number[];
  cols: number;
  rows: number;
  strideW: number;
  strideH: number;
  glyphs: GlyphMetric[];
} {
  const charList = Array.from(chars).slice(0, MAX_GLYPHS);
  const count = charList.length;
  const cols = Math.min(count, 16);
  const rows = Math.ceil(count / cols);
  const strideW = cellW + pad * 2;
  const strideH = cellH + pad * 2;

  const canvas = document.createElement("canvas");
  canvas.width = cols * strideW;
  canvas.height = rows * strideH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return {
      canvas,
      charList,
      densityOrder: charList.map((_, i) => i),
      cols,
      rows,
      strideW,
      strideH,
      glyphs: charList.map(() => ({ vec: [0, 0, 0, 0, 0, 0] })),
    };
  }

  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(cellH * 0.84)}px ${fontFamily}`;

  const rawGlyphs: GlyphMetric[] = [];
  const rawMeans: number[] = [];
  let maxMean = 0.001;

  for (let i = 0; i < count; i++) {
    const ch = charList[i];
    const gx = (i % cols) * strideW + pad;
    const gy = Math.floor(i / cols) * strideH + pad;

    // Clip strictly to the inner cell rect so wide Unicode/katakana glyphs never bleed into neighbors.
    ctx.save();
    ctx.beginPath();
    ctx.rect(gx, gy, cellW, cellH);
    ctx.clip();
    ctx.fillText(ch, gx + cellW / 2, gy + cellH / 2 + 1);
    ctx.restore();

    if (!computeMetrics) continue;

    const img = ctx.getImageData(gx, gy, cellW, cellH).data;
    const vec: Vec6 = [0, 0, 0, 0, 0, 0];
    const counts = [0, 0, 0, 0, 0, 0];

    for (let y = 0; y < cellH; y++) {
      const ny = (y + 0.5) / cellH;
      for (let x = 0; x < cellW; x++) {
        const nx = (x + 0.5) / cellW;
        const val = img[(y * cellW + x) * 4] / 255;
        for (let k = 0; k < 6; k++) {
          const c = STAGGERED_6D_CIRCLES[k];
          const dx = nx - c.x;
          const dy = ny - c.y;
          if (dx * dx + dy * dy <= c.r * c.r) {
            vec[k] += val;
            counts[k]++;
          }
        }
      }
    }

    let sum = 0;
    for (let k = 0; k < 6; k++) {
      vec[k] = counts[k] > 0 ? vec[k] / counts[k] : 0;
      sum += vec[k];
    }
    const mean = sum / 6;
    if (mean > maxMean) maxMean = mean;
    rawMeans.push(mean);
    rawGlyphs.push({ vec });
  }

  if (!computeMetrics) {
    return {
      canvas,
      charList,
      densityOrder: charList.map((_, i) => i),
      cols,
      rows,
      strideW,
      strideH,
      glyphs: charList.map(() => ({ vec: [0, 0, 0, 0, 0, 0] as Vec6 })),
    };
  }

  const densityOrder = rawMeans
    .map((m, i) => ({ m, i }))
    .sort((a, b) => a.m - b.m || a.i - b.i)
    .map((entry) => entry.i);

  const norm = maxMean;
  const glyphs = rawGlyphs.map((g) => ({
    vec: [
      Math.min(1, g.vec[0] / norm),
      Math.min(1, g.vec[1] / norm),
      Math.min(1, g.vec[2] / norm),
      Math.min(1, g.vec[3] / norm),
      Math.min(1, g.vec[4] / norm),
      Math.min(1, g.vec[5] / norm),
    ] as Vec6,
  }));

  return { canvas, charList, densityOrder, cols, rows, strideW, strideH, glyphs };
}
