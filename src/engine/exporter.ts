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

function stripControls(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  if (!isSafeGlyphCodePoint(code)) return " ";
  return ch;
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
    cp >= 0x1f000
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

function isLightHex(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  return (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255 > 0.5;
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
  return frame.cells.map((row) => row.map((c) => c.char).join("")).join("\n") + "\n";
}

/**
 * 24-bit True Color ANSI export.
 * Emits an explicit canvas background for light themes (e.g., Paper) so dark ink remains legible
 * on dark terminals, and uses ;49 (terminal default) on dark themes when cell bg is inactive.
 */
export function exportAnsi(frame: AsciiFrame): string {
  const bgLower = frame.bgHex.toLowerCase();
  const forceCanvasBg = isLightHex(frame.bgHex);
  const [cr, cg, cb] = hexToRgb(frame.bgHex);
  const lines: string[] = [];

  for (const row of frame.cells) {
    let line = "";
    let prevKey = "";
    for (const cell of row) {
      const ch = stripControls(cell.char);
      const cellBgHex = rgbToHex(...cell.bg).toLowerCase();
      const useCellBg = cell.bgActive && cellBgHex !== bgLower;
      if (!forceCanvasBg && !useCellBg && ch === " ") {
        if (prevKey !== "" && !prevKey.endsWith("49")) {
          line += "\x1b[49m";
          prevKey = "49";
        }
        line += ch;
        continue;
      }
      const fgCode = `38;2;${cell.fg[0]};${cell.fg[1]};${cell.fg[2]}`;
      const bgCode = useCellBg
        ? `;48;2;${cell.bg[0]};${cell.bg[1]};${cell.bg[2]}`
        : forceCanvasBg
          ? `;48;2;${cr};${cg};${cb}`
          : ";49";
      const key = `${fgCode}${bgCode}`;
      if (key !== prevKey) {
        line += `\x1b[${key}m`;
        prevKey = key;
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
export function exportSvg(frame: AsciiFrame, cellW = 8, cellH = 14): string {
  const cw = Number(cellW.toFixed(2));
  const ch = Number(cellH.toFixed(2));
  const width = Number((frame.cols * cw).toFixed(2));
  const height = Number((frame.rows * ch).toFixed(2));
  const bgLower = frame.bgHex.toLowerCase();
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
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
    [0.28, 0.14, 0x01],
    [0.28, 0.38, 0x02],
    [0.28, 0.62, 0x04],
    [0.72, 0.14, 0x08],
    [0.72, 0.38, 0x10],
    [0.72, 0.62, 0x20],
    [0.28, 0.86, 0x40],
    [0.72, 0.86, 0x80],
  ];
  const dotR = Math.min(cw * 0.16, ch * 0.085);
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
      if (isWideChar(chClean)) {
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
        if ((next.kind === 1 || next.kind === 2) && !isWideChar(nextCh) && rgbToHex(...next.fg) === fgHex) {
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
 * Note: browsers render using local monospace metrics; use SVG or PNG for exact pixel geometry.
 */
export function exportHtml(frame: AsciiFrame, title = "Model2ASCII Export"): string {
  const bgLower = frame.bgHex.toLowerCase();
  const rowsHtml: string[] = [];

  for (let r = 0; r < frame.rows; r++) {
    let line = "";
    let c = 0;
    while (c < frame.cols) {
      const cell = frame.cells[r][c];
      const fg = rgbToHex(...cell.fg).toLowerCase();
      const cellBg = rgbToHex(...cell.bg).toLowerCase();
      const useBg = cell.bgActive && cellBg !== bgLower;
      const style = useBg ? `color:${fg};background:${cellBg}` : cell.char === " " ? "" : `color:${fg}`;
      if (isWideChar(cell.char)) {
        line += `<span class="w"${style ? ` style="${style}"` : ""}><i>${escapeHtml(cell.char)}</i></span>`;
        c++;
        continue;
      }
      let text = cell.char;
      let end = c + 1;
      while (end < frame.cols) {
        const next = frame.cells[r][end];
        if (isWideChar(next.char)) break;
        const nFg = rgbToHex(...next.fg).toLowerCase();
        const nBg = rgbToHex(...next.bg).toLowerCase();
        const nUseBg = next.bgActive && nBg !== bgLower;
        const nStyle = nUseBg ? `color:${nFg};background:${nBg}` : next.char === " " ? "" : `color:${nFg}`;
        if (nStyle !== style) break;
        text += next.char;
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
<title>${escapeHtml(title)}</title>
<style>
  html,body{margin:0;padding:24px;background:${escapeHtml(frame.bgHex)};display:grid;place-items:center;min-height:100vh}
  pre{margin:0;font:600 10px/1 "JetBrains Mono","Cascadia Mono",Consolas,monospace;font-variant-ligatures:none;letter-spacing:0;white-space:pre}
  .w{display:inline-block;width:1ch;height:10px;line-height:10px;text-align:center;vertical-align:top;overflow:hidden}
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

export class CanvasRecorder {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private stopPromise: Promise<{ blob: Blob; ext: string }> | null = null;
  private stopReject: ((err: Error) => void) | null = null;
  private activeMime = "video/webm";
  private onUnexpectedError: ((err: Error) => void) | null = null;

  start(canvas: HTMLCanvasElement, fps = 30, onError?: (err: Error) => void): void {
    this.abort();
    if (typeof MediaRecorder === "undefined") {
      throw new Error("Video recording is not supported in this browser.");
    }
    const stream = canvas.captureStream(fps);
    this.stream = stream;
    this.onUnexpectedError = onError ?? null;
    try {
      const candidates = [
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
        "video/mp4",
      ];
      const preferred = candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
      const rec = preferred
        ? new MediaRecorder(stream, { mimeType: preferred, videoBitsPerSecond: 6_000_000 })
        : new MediaRecorder(stream);
      this.activeMime = rec.mimeType || preferred || "video/webm";
      const sessionChunks: Blob[] = [];
      this.chunks = sessionChunks;
      rec.ondataavailable = (ev) => {
        if (this.recorder === rec && ev.data.size > 0) sessionChunks.push(ev.data);
      };
      rec.onerror = () => {
        if (this.recorder !== rec) return;
        const err = new Error("Recording failed unexpectedly.");
        const cb = this.onUnexpectedError;
        rec.ondataavailable = null;
        rec.onstop = null;
        rec.onerror = null;
        if (rec.state !== "inactive") {
          try {
            rec.stop();
          } catch {
            // Ignore teardown errors after recorder failure.
          }
        }
        this.cleanup();
        cb?.(err);
      };
      rec.start(100);
      this.recorder = rec;
    } catch (err) {
      this.cleanup();
      throw err instanceof Error ? err : new Error("Could not start video recording.");
    }
  }

  stop(): Promise<{ blob: Blob; ext: string }> {
    if (this.stopPromise) return this.stopPromise;
    const rec = this.recorder;
    if (!rec) {
      return Promise.reject(new Error("No active recording."));
    }
    this.onUnexpectedError = null;
    const promise = new Promise<{ blob: Blob; ext: string }>((resolve, reject) => {
      this.stopReject = reject;
      const finish = (err?: Error) => {
        const mime = this.activeMime;
        const blob = new Blob(this.chunks, { type: mime });
        this.cleanup();
        if (err) reject(err);
        else resolve({ blob, ext: extensionForMime(mime) });
      };
      rec.onstop = () => finish();
      rec.onerror = () => finish(new Error("Recording failed unexpectedly."));
      if (rec.state === "inactive") {
        finish();
        return;
      }
      try {
        rec.stop();
      } catch (err) {
        finish(err instanceof Error ? err : new Error("Failed to stop recording."));
      }
    });
    if (this.recorder === rec) {
      this.stopPromise = promise;
    }
    return promise;
  }

  abort(): void {
    this.onUnexpectedError = null;
    const rejectStop = this.stopReject;
    const rec = this.recorder;
    if (rec) {
      rec.ondataavailable = null;
      rec.onstop = null;
      rec.onerror = null;
      if (rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {
          // Ignore teardown errors on abort.
        }
      }
    }
    this.cleanup();
    rejectStop?.(new DOMException("Recording aborted.", "AbortError"));
  }

  private cleanup(): void {
    this.onUnexpectedError = null;
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.recorder = null;
    this.chunks = [];
    this.stopPromise = null;
    this.stopReject = null;
  }
}
