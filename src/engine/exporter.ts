import {
  brailleCharFromMask,
  EDGE_CHARS,
  isSafeGlyphCodePoint,
  quadrantCharFromMask,
} from "./charsets";
import { rgbToHex } from "./palettes";

export type CellKind = 0 | 1 | 2 | 3 | 4;

export interface AsciiCell {
  kind: CellKind;
  code: number;
  char: string;
  fg: [number, number, number];
  bg: [number, number, number];
  bgActive: boolean;
}

export interface AsciiFrame {
  cols: number;
  rows: number;
  bgHex: string;
  cells: AsciiCell[][];
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function creditComment(credit?: string): string {
  if (!credit) return "";
  // XML comments forbid double hyphens, including those inside longer runs.
  const clean = credit.replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "");
  return `<!-- ${escapeHtml(clean).replace(/-(?=-)/g, "- ")} -->`;
}

function stripControls(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  if (!isSafeGlyphCodePoint(code)) return " ";
  return ch;
}

const ASCII_PRINTABLE_RE = /^[\x20-\x7e]$/;

function needsCellIsolation(ch: string): boolean {
  return !ASCII_PRINTABLE_RE.test(ch);
}

function isWideChar(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1b000 && cp <= 0x1b16f) ||
    (cp >= 0x1f100 && cp <= 0x1f1ff) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [0, 0, 0];
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 0,
    parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

/**
 * Build an AsciiFrame directly from the GPU's authoritative cols x rows cell render targets.
 * Guarantees 1:1 parity between the live preview and TXT / ANSI / SVG / HTML exports.
 * Row order in WebGL readRenderTargetPixels is bottom-up, so we flip rows into top-down order.
 */
export function frameFromCellBuffers(
  metaRgba: Uint8Array,
  fgRgba: Uint8Array,
  bgRgba: Uint8Array,
  cols: number,
  rows: number,
  charList: string[],
  bgHex: string
): AsciiFrame {
  const cells: AsciiCell[][] = [];
  for (let r = 0; r < rows; r++) {
    const srcRow = rows - 1 - r;
    const rowCells: AsciiCell[] = [];
    for (let c = 0; c < cols; c++) {
      const i = (srcRow * cols + c) * 4;
      const code = metaRgba[i];
      const kind = Math.min(4, Math.max(0, Math.round((metaRgba[i + 3] / 255) * 4))) as CellKind;
      const fg: [number, number, number] = [fgRgba[i], fgRgba[i + 1], fgRgba[i + 2]];
      const bg: [number, number, number] = [bgRgba[i], bgRgba[i + 1], bgRgba[i + 2]];
      const bgActive = bgRgba[i + 3] > 2;

      let char = " ";
      if (kind === 1) {
        char = stripControls(charList[Math.min(charList.length - 1, code)] ?? " ");
      } else if (kind === 2) {
        char = EDGE_CHARS[Math.min(EDGE_CHARS.length - 1, code)] ?? "|";
      } else if (kind === 3) {
        char = brailleCharFromMask(code);
      } else if (kind === 4) {
        char = quadrantCharFromMask(code);
      }

      rowCells.push({ kind, code, char, fg, bg, bgActive });
    }
    cells.push(rowCells);
  }
  return { cols, rows, bgHex, cells };
}

export function exportTxt(frame: AsciiFrame): string {
  return frame.cells.map((row) => row.map((c) => stripControls(c.char)).join("")).join("\n") + "\n";
}

/**
 * 24-bit True Color ANSI export.
 * Emits an explicit palette background across the full grid so both light (e.g., Paper)
 * and dark themes match the preview on any terminal background, while omitting unused
 * foreground color codes on blank spaces.
 */
export function exportAnsi(frame: AsciiFrame): string {
  const bgLower = frame.bgHex.toLowerCase();
  const [cr, cg, cb] = hexToRgb(frame.bgHex);
  const canvasBgKey = `48;2;${cr};${cg};${cb}`;
  const lines: string[] = [];

  for (const row of frame.cells) {
    let line = "";
    let prevFg = "";
    let prevBg = "";
    for (const cell of row) {
      const ch = stripControls(cell.char);
      const cellBgHex = rgbToHex(...cell.bg).toLowerCase();
      const useCellBg = cell.bgActive && cellBgHex !== bgLower;
      const bgKey = useCellBg ? `48;2;${cell.bg[0]};${cell.bg[1]};${cell.bg[2]}` : canvasBgKey;
      const isBlank = (ch === " " && !(cell.kind === 4 && cell.code > 0)) || (cell.kind === 3 && cell.code === 0);
      if (isBlank) {
        if (bgKey !== prevBg) {
          line += `\x1b[${bgKey}m`;
          prevBg = bgKey;
        }
        line += ch;
        continue;
      }
      const fgKey = `38;2;${cell.fg[0]};${cell.fg[1]};${cell.fg[2]}`;
      const codes: string[] = [];
      if (fgKey !== prevFg) {
        codes.push(fgKey);
        prevFg = fgKey;
      }
      if (bgKey !== prevBg) {
        codes.push(bgKey);
        prevBg = bgKey;
      }
      if (codes.length > 0) {
        line += `\x1b[${codes.join(";")}m`;
      }
      line += ch;
    }
    lines.push(line + "\x1b[0m");
  }
  return lines.join("\n") + "\n";
}

/**
 * Scalable SVG export matching live cell aspect ratio:
 * - True run-length grouping for cell backgrounds and solid full blocks (code === 15)
 * - Geometric <rect> primitives for partial 2x2 quadrant blocks (zero tofu boxes)
 * - Geometric <circle> primitives for 2x4 Braille dots (razor sharp everywhere)
 * - Code-point accurate textLength runs split across multi-space gaps
 */
export function exportSvg(frame: AsciiFrame, cellW = 8, cellH = 14, credit?: string): string {
  const cw = Number(cellW.toFixed(2));
  const ch = Number(cellH.toFixed(2));
  const width = Number((frame.cols * cw).toFixed(2));
  const height = Number((frame.rows * ch).toFixed(2));
  const bgLower = frame.bgHex.toLowerCase();
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    creditComment(credit),
    `<rect width="100%" height="100%" fill="${escapeHtml(frame.bgHex)}"/>`,
  ];

  // Background cell rects (run-length grouped per row, crisp exact bounds; skip full-block cells covered 100%)
  parts.push(`<g shape-rendering="crispEdges">`);
  for (let r = 0; r < frame.rows; r++) {
    let c = 0;
    while (c < frame.cols) {
      const cell = frame.cells[r][c];
      const cellBgHex = rgbToHex(...cell.bg).toLowerCase();
      if (!cell.bgActive || cellBgHex === bgLower || (cell.kind === 4 && cell.code === 15)) {
        c++;
        continue;
      }
      let end = c + 1;
      while (end < frame.cols) {
        const next = frame.cells[r][end];
        if (!next.bgActive || (next.kind === 4 && next.code === 15) || rgbToHex(...next.bg).toLowerCase() !== cellBgHex) break;
        end++;
      }
      parts.push(
        `<rect x="${(c * cw).toFixed(2)}" y="${(r * ch).toFixed(2)}" width="${((end - c) * cw).toFixed(2)}" height="${ch.toFixed(2)}" fill="${cellBgHex}"/>`
      );
      c = end;
    }
  }

  // Solid full-block cells (kind 4, code 15) run-length grouped per row (skip canvas-bg matches)
  for (let r = 0; r < frame.rows; r++) {
    let c = 0;
    while (c < frame.cols) {
      const cell = frame.cells[r][c];
      const fgHex = rgbToHex(...cell.fg).toLowerCase();
      if (cell.kind !== 4 || cell.code !== 15 || fgHex === bgLower) {
        c++;
        continue;
      }
      let end = c + 1;
      while (end < frame.cols) {
        const next = frame.cells[r][end];
        if (next.kind !== 4 || next.code !== 15 || rgbToHex(...next.fg).toLowerCase() !== fgHex) break;
        end++;
      }
      parts.push(
        `<rect x="${(c * cw).toFixed(2)}" y="${(r * ch).toFixed(2)}" width="${((end - c) * cw).toFixed(2)}" height="${ch.toFixed(2)}" fill="${fgHex}"/>`
      );
      c = end;
    }
  }
  parts.push(`</g>`);

  // Geometric primitives for Braille (kind 3) and partial 2x2 quadrant blocks (kind 4, code 1..14)
  const dotOffsets: ReadonlyArray<[number, number, number]> = [
    [0.25, 0.125, 0x01],
    [0.25, 0.375, 0x02],
    [0.25, 0.625, 0x04],
    [0.75, 0.125, 0x08],
    [0.75, 0.375, 0x10],
    [0.75, 0.625, 0x20],
    [0.25, 0.875, 0x40],
    [0.75, 0.875, 0x80],
  ];
  const dotR = Math.min(cw * 0.16, ch * 0.08);
  const quadParts: string[] = [];

  for (let r = 0; r < frame.rows; r++) {
    for (let c = 0; c < frame.cols; c++) {
      const cell = frame.cells[r][c];
      if (cell.kind === 3 && cell.code > 0) {
        const fgHex = rgbToHex(...cell.fg);
        for (const [ox, oy, bit] of dotOffsets) {
          if (cell.code & bit) {
            const cx = (c + ox) * cw;
            const cy = (r + oy) * ch;
            parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${dotR.toFixed(2)}" fill="${fgHex}"/>`);
          }
        }
      } else if (cell.kind === 4 && cell.code > 0 && cell.code < 15) {
        const fgHex = rgbToHex(...cell.fg);
        const hw = cw * 0.5;
        const hh = ch * 0.5;
        const x0 = c * cw;
        const y0 = r * ch;
        if (cell.code & 0x01) quadParts.push(`<rect x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${hw.toFixed(2)}" height="${hh.toFixed(2)}" fill="${fgHex}"/>`);
        if (cell.code & 0x02) quadParts.push(`<rect x="${(x0 + hw).toFixed(2)}" y="${y0.toFixed(2)}" width="${hw.toFixed(2)}" height="${hh.toFixed(2)}" fill="${fgHex}"/>`);
        if (cell.code & 0x04) quadParts.push(`<rect x="${x0.toFixed(2)}" y="${(y0 + hh).toFixed(2)}" width="${hw.toFixed(2)}" height="${hh.toFixed(2)}" fill="${fgHex}"/>`);
        if (cell.code & 0x08) quadParts.push(`<rect x="${(x0 + hw).toFixed(2)}" y="${(y0 + hh).toFixed(2)}" width="${hw.toFixed(2)}" height="${hh.toFixed(2)}" fill="${fgHex}"/>`);
      }
    }
  }
  if (quadParts.length > 0) {
    parts.push(`<g shape-rendering="crispEdges">`);
    for (let i = 0; i < quadParts.length; i++) {
      parts.push(quadParts[i]);
    }
    parts.push(`</g>`);
  }

  // Run-length grouped text spans for glyph cells (kind 1 & 2)
  parts.push(
    `<g font-family="'JetBrains Mono','Cascadia Mono','Consolas',monospace" font-size="${(ch * 0.9).toFixed(1)}" font-weight="600" dominant-baseline="central" xml:space="preserve">`
  );
  for (let r = 0; r < frame.rows; r++) {
    const y = ((r + 0.5) * ch).toFixed(1);
    let c = 0;
    while (c < frame.cols) {
      const cell = frame.cells[r][c];
      if ((cell.kind !== 1 && cell.kind !== 2) || cell.char === " ") {
        c++;
        continue;
      }
      const fgHex = rgbToHex(...cell.fg);
      const chClean = stripControls(cell.char);
      if (needsCellIsolation(chClean)) {
        parts.push(
          `<text x="${(c * cw).toFixed(2)}" y="${y}" textLength="${cw.toFixed(2)}" lengthAdjust="spacingAndGlyphs" fill="${fgHex}">${escapeHtml(chClean)}</text>`
        );
        c++;
        continue;
      }
      const glyphs: string[] = [chClean];
      let spaceStreak = 0;
      let end = c + 1;
      while (end < frame.cols) {
        const next = frame.cells[r][end];
        const nextCh = stripControls(next.char);
        if ((next.kind === 1 || next.kind === 2) && nextCh === " ") {
          // Break runs across multi-space gaps so spacingAndGlyphs never stretches sparse text.
          if (spaceStreak >= 1) break;
          glyphs.push(" ");
          spaceStreak++;
          end++;
          continue;
        }
        if ((next.kind === 1 || next.kind === 2) && !needsCellIsolation(nextCh) && rgbToHex(...next.fg) === fgHex) {
          glyphs.push(nextCh);
          spaceStreak = 0;
          end++;
          continue;
        }
        break;
      }
      while (glyphs.length > 0 && glyphs[glyphs.length - 1] === " ") {
        glyphs.pop();
      }
      const runCols = glyphs.length;
      if (runCols > 0) {
        const text = glyphs.join("");
        parts.push(
          `<text x="${(c * cw).toFixed(2)}" y="${y}" textLength="${(runCols * cw).toFixed(2)}" lengthAdjust="spacingAndGlyphs" fill="${fgHex}">${escapeHtml(text)}</text>`
        );
      }
      c = end;
    }
  }

  parts.push("</g></svg>\n");
  return parts.join("");
}

/**
 * Self-contained HTML viewer with true run-length span grouping.
 * Browsers render using local monospace metrics. Use PNG for exact viewport pixels.
 */
export function exportHtml(frame: AsciiFrame, title = "Model2ASCII Export", credit?: string): string {
  const bgLower = frame.bgHex.toLowerCase();
  const rowsHtml: string[] = [];

  for (let r = 0; r < frame.rows; r++) {
    let line = "";
    let c = 0;
    while (c < frame.cols) {
      const cell = frame.cells[r][c];
      const chClean = stripControls(cell.char);
      const fg = rgbToHex(...cell.fg).toLowerCase();
      const cellBg = rgbToHex(...cell.bg).toLowerCase();
      const useBg = cell.bgActive && cellBg !== bgLower;
      const style = useBg ? `color:${fg};background:${cellBg}` : chClean === " " ? "" : `color:${fg}`;
      if (isWideChar(chClean)) {
        line += `<span class="w"${style ? ` style="${style}"` : ""}><i>${escapeHtml(chClean)}</i></span>`;
        c++;
        continue;
      }
      if (needsCellIsolation(chClean)) {
        line += `<span class="c"${style ? ` style="${style}"` : ""}>${escapeHtml(chClean)}</span>`;
        c++;
        continue;
      }
      let text = chClean;
      let end = c + 1;
      while (end < frame.cols) {
        const next = frame.cells[r][end];
        const nextCh = stripControls(next.char);
        if (needsCellIsolation(nextCh)) break;
        const nFg = rgbToHex(...next.fg).toLowerCase();
        const nBg = rgbToHex(...next.bg).toLowerCase();
        const nUseBg = next.bgActive && nBg !== bgLower;
        const nStyle = nUseBg ? `color:${nFg};background:${nBg}` : nextCh === " " ? "" : `color:${nFg}`;
        if (nStyle !== style) break;
        text += nextCh;
        end++;
      }
      line += style ? `<span style="${style}">${escapeHtml(text)}</span>` : escapeHtml(text);
      c = end;
    }
    rowsHtml.push(line);
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(title)}</title>${creditComment(credit)}
<style>
  html,body{margin:0;padding:24px;background:${escapeHtml(frame.bgHex)};display:grid;place-items:center;min-height:100vh}
  pre{margin:0;font:600 10px/1 "JetBrains Mono","Cascadia Mono",Consolas,monospace;font-variant-ligatures:none;letter-spacing:0;white-space:pre}
  .c,.w{display:inline-block;width:1ch;height:10px;line-height:10px;text-align:center;vertical-align:top;overflow:hidden;unicode-bidi:isolate}
  .w>i{display:inline-block;font-style:normal;font-size:0.62em;line-height:10px}
</style>
</head>
<body><pre>${rowsHtml.join("\n")}</pre></body>
</html>
`;
}

export function downloadBlob(content: Blob | string, filename: string, mime = "text/plain;charset=utf-8"): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function extensionForMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("mp4")) return "mp4";
  if (lower.includes("matroska") || lower.includes("mkv")) return "mkv";
  return "webm";
}

/** Insert Latin-1 metadata without decoding or re-encoding any image data. */
export function embedPngTextChunk(png: Uint8Array, keyword: string, text: string): Uint8Array<ArrayBuffer> {
  const end = png.length - 12;
  if (end < 8 || ![137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => png[i] === b) ||
      ![0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130].every((b, i) => png[end + i] === b)) {
    throw new Error("Invalid PNG capture.");
  }
  if (!/^[\x20-\x7e\xa1-\xff]{1,79}$/.test(keyword) || /(^ |  | $)/.test(keyword) || /[^\x01-\xff]/.test(text)) {
    throw new Error("Invalid PNG text metadata.");
  }
  const data = keyword + "\0" + text;
  const result = new Uint8Array(png.length + data.length + 12);
  const view = new DataView(result.buffer);
  result.set(png.subarray(0, end));
  view.setUint32(end, data.length);
  const bytes = Uint8Array.from("tEXt" + data, (ch) => ch.charCodeAt(0));
  result.set(bytes, end + 4);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  view.setUint32(end + 4 + bytes.length, ~crc);
  result.set(png.subarray(end), result.length - 12);
  return result;
}

// EBML element IDs retain the marker bit. Sizes omit it and reserve all ones for unknown length.
// The width is one plus the leading zero count in the first byte (clz32 includes 24 padding bits).
function readElement(bytes: Uint8Array, start: number, limit: number) {
  const idWidth = Math.clz32(bytes[start]) - 23;
  if (idWidth > 4 || start + idWidth >= limit) throw new Error("Invalid EBML ID");
  let id = 0;
  for (let i = start; i < start + idWidth; i++) id = id * 256 + bytes[i];
  const sizeAt = start + idWidth;
  const width = Math.clz32(bytes[sizeAt]) - 23;
  const data = sizeAt + width;
  if (width > 8 || data > limit || data > bytes.length) throw new Error("Invalid EBML size");
  const mask = 0xff >>> width;
  let size = bytes[sizeAt] & mask;
  let unknown = size === mask;
  for (let i = sizeAt + 1; i < data; i++) {
    size = size * 256 + bytes[i];
    unknown = unknown && bytes[i] === 0xff;
  }
  if (!unknown && size > limit - data) throw new Error("Truncated EBML element");
  return { id, sizeAt, width, data, end: unknown ? limit : data + size, unknown };
}

const WEBM_WINDOW = 1024 * 1024;

// Check block boundaries even for unknown-size Clusters. Keep only a window of a long video in RAM.
async function hasOnlyClusters(blob: Blob, offset: number, bytes: Uint8Array): Promise<boolean> {
  let base = 0;
  let clusterEnd = offset;
  let openEnded = false;
  while (offset < blob.size) {
    if (offset + 12 > base + bytes.length && base + bytes.length < blob.size) {
      base = offset;
      bytes = new Uint8Array(await blob.slice(base, base + WEBM_WINDOW).arrayBuffer());
    }
    const atBoundary = offset === clusterEnd;
    const element = readElement(bytes, offset - base, (atBoundary ? blob.size : clusterEnd) - base);
    if (atBoundary || (openEnded && element.id === 0x1f43b675)) {
      if (element.id !== 0x1f43b675 || element.data === element.end) return false;
      clusterEnd = base + element.end;
      openEnded = element.unknown;
      offset = base + element.data;
    } else {
      // Timestamp, SimpleBlock, BlockGroup, PrevSize, Void. Reject indexes and absolute positions.
      if (element.unknown || ![0xe7, 0xa3, 0xa0, 0xab, 0xec].includes(element.id)) return false;
      offset = base + element.end;
    }
  }
  return true;
}

/** Only grow unindexed, streaming WebM. Never move data addressed by a SeekHead or Cues. */
export async function patchWebmDuration(blob: Blob, durationMs: number): Promise<Blob> {
  if (!/^video\/webm(?:;|$)/i.test(blob.type) || !Number.isFinite(durationMs) || durationMs <= 0) return blob;
  try {
    const bytes = new Uint8Array(await blob.slice(0, WEBM_WINDOW).arrayBuffer());
    const header = readElement(bytes, 0, bytes.length);
    if (header.id !== 0x1a45dfa3 || header.unknown) return blob;
    let webm = false;
    for (let p = header.data; p < header.end;) {
      const field = readElement(bytes, p, header.end);
      if (field.unknown) return blob;
      if (field.id === 0x4282) {
        if (webm || field.end - field.data !== 4 || new DataView(bytes.buffer).getUint32(field.data) !== 0x7765626d) return blob;
        webm = true;
      }
      p = field.end;
    }
    const segment = readElement(bytes, header.end, blob.size);
    if (!webm || segment.id !== 0x18538067 || !segment.unknown) return blob;
    const info = readElement(bytes, segment.data, bytes.length);
    if (info.id !== 0x1549a966 || info.unknown) return blob;
    let scale: number | undefined;
    let durationAt: number | undefined;
    for (let p = info.data; p < info.end;) {
      const field = readElement(bytes, p, info.end);
      if (field.unknown || field.id === 0xbf) return blob; // CRC-32 would become stale.
      if (field.id === 0x2ad7b1) {
        if (scale !== undefined || field.end - field.data > 8) return blob;
        scale = 0;
        for (let i = field.data; i < field.end; i++) scale = scale * 256 + bytes[i];
        if (!scale || !Number.isSafeInteger(scale)) return blob;
      } else if (field.id === 0x4489) {
        if (durationAt !== undefined || field.end - field.data !== 8) return blob;
        durationAt = field.data;
      }
      p = field.end;
    }
    const tracks = readElement(bytes, info.end, segment.end);
    if (tracks.id !== 0x1654ae6b || tracks.unknown || tracks.end === segment.end) return blob;
    if (!(await hasOnlyClusters(blob, tracks.end, bytes))) return blob;
    const duration = new Uint8Array([0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0]);
    new DataView(duration.buffer).setFloat64(3, durationMs * 1_000_000 / (scale ?? 1_000_000));
    if (durationAt !== undefined) {
      return new Blob([blob.slice(0, durationAt), duration.subarray(3), blob.slice(durationAt + 8)], { type: blob.type });
    }
    let size = info.end - info.data + duration.length;
    if (size >= 2 ** (7 * info.width) - 1) return blob;
    for (let i = info.data - 1; i >= info.sizeAt; i--) {
      bytes[i] = size & 0xff;
      size = Math.floor(size / 256);
    }
    bytes[info.sizeAt] |= 0x100 >>> info.width;
    return new Blob([bytes.subarray(0, info.end), duration, blob.slice(info.end)], { type: blob.type });
  } catch {
    return blob;
  }
}

type Recording = { blob: Blob; ext: string };

export class CanvasRecorder {
  private session: { stop: () => Promise<Recording>; abort: () => void } | null = null;

  start(
    canvas: HTMLCanvasElement,
    fps = 30,
    onError?: (err: Error) => void,
    onUnexpectedStop?: (result: Recording) => void
  ): void {
    this.abort();
    if (typeof MediaRecorder === "undefined") {
      throw new Error("Video recording is not supported in this browser.");
    }
    const stream = canvas.captureStream(fps);
    const releaseTracks = () => stream.getTracks().forEach((track) => track.stop());
    try {
      const candidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
      const preferred = candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
      const rec = preferred
        ? new MediaRecorder(stream, { mimeType: preferred, videoBitsPerSecond: 6_000_000 })
        : new MediaRecorder(stream);
      const initialMime = rec.mimeType || preferred || "video/webm";
      const chunks: Blob[] = [];
      const startedAt = performance.now();
      let stoppedAt: number | undefined;
      let stopEventFired = false;
      let fallback: ReturnType<typeof setTimeout> | undefined;
      let result: Promise<Recording> | undefined;
      let resolveStop: ((result: Recording) => void) | undefined;
      let rejectStop: ((err: Error) => void) | undefined;

      const cleanup = () => {
        clearTimeout(fallback);
        rec.ondataavailable = null;
        rec.onstop = null;
        rec.onerror = null;
        if (rec.state !== "inactive") {
          try {
            rec.stop();
          } catch {
            // Best effort after a recorder error or abort.
          }
        }
        releaseTracks();
      };
      const fail = (err: Error) => {
        if (this.session !== session) return;
        this.session = null;
        if (!stopEventFired) cleanup();
        if (rejectStop) rejectStop(err);
        else onError?.(err);
      };
      const finish = async () => {
        if (stopEventFired || this.session !== session) return;
        stopEventFired = true;
        const elapsed = (stoppedAt ?? performance.now()) - startedAt;
        const mime = chunks.find((c) => c.type)?.type || rec.mimeType || initialMime;
        cleanup();
        if (!chunks.length) {
          fail(new Error("Recording captured no frames. Try resuming motion or recording longer."));
          return;
        }
        let blob: Blob;
        try {
          blob = await patchWebmDuration(new Blob(chunks, { type: mime }), elapsed);
        } catch (err) {
          fail(err instanceof Error ? err : new Error("Could not save recording."));
          return;
        }
        if (this.session !== session) return;
        this.session = null;
        const recording = { blob, ext: extensionForMime(mime) };
        if (resolveStop) resolveStop(recording);
        else onUnexpectedStop?.(recording);
      };
      const session = {
        stop: (): Promise<Recording> => {
          if (result) return result;
          result = new Promise<Recording>((resolve, reject) => {
            resolveStop = resolve;
            rejectStop = reject;
          });
          stoppedAt = performance.now();
          if (stopEventFired) return result;
          if (rec.state === "inactive") {
            // Inactive can precede the queued final dataavailable and stop events.
            fallback = setTimeout(finish, 500);
          } else {
            for (const track of stream.getTracks()) {
              const capturable = track as MediaStreamTrack & { requestFrame?: () => void };
              if (typeof capturable.requestFrame === "function") capturable.requestFrame();
            }
            try {
              rec.stop();
              if (!stopEventFired) {
                fallback = setTimeout(finish, (rec.state as string) === "inactive" ? 500 : 2500);
              }
            } catch (err) {
              fail(err instanceof Error ? err : new Error("Failed to stop recording."));
            }
          }
          return result;
        },
        abort: () => {
          this.session = null;
          if (!stopEventFired) cleanup();
          rejectStop?.(new DOMException("Recording aborted.", "AbortError"));
        },
      };
      rec.ondataavailable = (ev) => {
        if (this.session === session && !stopEventFired && ev.data.size > 0) chunks.push(ev.data);
      };
      rec.onstop = finish;
      rec.onerror = () => fail(new Error("Recording failed unexpectedly."));
      this.session = session;
      rec.start(100);
    } catch (err) {
      this.session = null;
      releaseTracks();
      throw err instanceof Error ? err : new Error("Could not start video recording.");
    }
  }

  stop(): Promise<Recording> {
    return this.session?.stop() ?? Promise.reject(new Error("No active recording."));
  }

  abort(): void {
    this.session?.abort();
  }
}
