import test from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";

import {
  brailleCharFromMask,
  MAX_GLYPHS,
  quadrantCharFromMask,
  resolveCharset,
} from "../src/engine/charsets.ts";
import { packPaletteStops, PALETTES, rgbToHex } from "../src/engine/palettes.ts";
import {
  CanvasRecorder,
  embedPngTextChunk,
  exportAnsi,
  exportHtml,
  exportSvg,
  exportTxt,
  extensionForMime,
  frameFromCellBuffers,
  patchWebmDuration,
} from "../src/engine/exporter.ts";
import { MediaSourceController } from "../src/engine/media.ts";
import { AsciiStudioEngine, HEAD_CREDIT } from "../src/engine/renderer.ts";
import { Scene3DController } from "../src/engine/scene3d.ts";
import * as THREE from "three";

test("resolveCharset dedupes, forces leading space, strips control/bidi/XML-illegal chars, and caps at MAX_GLYPHS", () => {
  assert.equal(resolveCharset("custom", "aaa"), " a");
  assert.equal(resolveCharset("custom", "   "), " .:-=+*#%@");
  assert.equal(resolveCharset("custom", "\x1b[31m\x00\x7f\x9b\u061c\u180e\u200b\u2028\u202e\uffffABaBA"), " [31mABa");
  assert.equal(resolveCharset("standard", "")[0], " ");
  const overlong = Array.from({ length: 140 }, (_, i) => String.fromCodePoint(0x21 + i)).join("");
  assert.equal(Array.from(resolveCharset("custom", overlong)).length, MAX_GLYPHS);
});

test("brailleCharFromMask and quadrantCharFromMask map all valid masks and mask overflow bits", () => {
  const expected = [
    " ", "▘", "▝", "▀",
    "▖", "▌", "▞", "▛",
    "▗", "▚", "▐", "▜",
    "▄", "▙", "▟", "█",
  ];
  for (let m = 0; m < 16; m++) {
    assert.equal(quadrantCharFromMask(m), expected[m]);
  }
  assert.equal(quadrantCharFromMask(0x13), "▀");
  for (let m = 0; m < 256; m++) {
    assert.equal(brailleCharFromMask(m), String.fromCharCode(0x2800 + m));
  }
  assert.equal(brailleCharFromMask(0x1ff), "\u28ff");
});

test("packPaletteStops preserves exact 3-stop Synth midpoint and 4-stop Thermal stops", () => {
  const synth = packPaletteStops(PALETTES.cyberpunk.stops);
  assert.equal(synth.count, 3);
  assert.equal(rgbToHex(synth.stops[1][0] * 255, synth.stops[1][1] * 255, synth.stops[1][2] * 255), "#f43fa4");

  const thermal = packPaletteStops(PALETTES.thermal.stops);
  assert.equal(thermal.count, 4);
  assert.equal(rgbToHex(thermal.stops[3][0] * 255, thermal.stops[3][1] * 255, thermal.stops[3][2] * 255), "#fffac6");
});

test("frameFromCellBuffers flips WebGL rows, maps all 5 CellKinds, and strips control chars", () => {
  const meta = new Uint8Array([
    0, 0, 0, 0,
    1, 0, 0, Math.round((1 / 4) * 255),
    2, 0, 0, Math.round((2 / 4) * 255),
    0x81, 0, 0, Math.round((3 / 4) * 255),
    0x03, 0, 0, Math.round((4 / 4) * 255),
    2, 0, 0, Math.round((1 / 4) * 255),
  ]);
  const fg = new Uint8Array([
    0, 0, 0, 255,
    10, 20, 30, 255,
    40, 50, 60, 255,
    255, 0, 128, 255,
    100, 200, 50, 255,
    250, 240, 230, 255,
  ]);
  const bg = new Uint8Array([
    0, 0, 0, 0,
    1, 2, 3, 255,
    0, 0, 0, 0,
    0, 0, 0, 0,
    10, 20, 30, 255,
    0, 0, 0, 0,
  ]);
  const frame = frameFromCellBuffers(meta, fg, bg, 3, 2, [" ", "\x1b", "A"], "#07080c");
  assert.equal(frame.cells[0][0].char, "\u2881");
  assert.equal(frame.cells[0][0].kind, 3);
  assert.equal(frame.cells[0][1].char, "▀");
  assert.equal(frame.cells[0][1].kind, 4);
  assert.equal(frame.cells[0][1].bgActive, true);
  assert.equal(frame.cells[0][2].char, "A");
  assert.equal(frame.cells[1][0].char, " ");
  assert.equal(frame.cells[1][1].char, " ");
  assert.equal(frame.cells[1][2].char, "-");
  assert.equal(frame.cells[1][2].bgActive, false);
});

test("exporters handle dark vs light ANSI bg, full-block RLE SVG, astral code-point width, sparse splits, and XSS", () => {
  const frame = {
    cols: 8,
    rows: 1,
    bgHex: "#07080c",
    cells: [[
      { kind: 1 as const, code: 1, char: "<", fg: [255, 0, 0] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 1 as const, code: 2, char: " ", fg: [0, 0, 0] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 1 as const, code: 2, char: " ", fg: [0, 0, 0] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 1 as const, code: 3, char: "A", fg: [255, 0, 0] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 3 as const, code: 0x09, char: "\u2809", fg: [0, 255, 0] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 4 as const, code: 0x0f, char: "█", fg: [255, 255, 0] as [number, number, number], bg: [10, 20, 40] as [number, number, number], bgActive: true },
      { kind: 4 as const, code: 0x0f, char: "█", fg: [255, 255, 0] as [number, number, number], bg: [10, 20, 40] as [number, number, number], bgActive: true },
      { kind: 4 as const, code: 0x03, char: "▀", fg: [255, 255, 0] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
    ]],
  };

  assert.equal(exportTxt(frame), "<  A\u2809██▀\n");
  const blank = { ...frame.cells[0][4], kind: 3 as const, code: 0, char: "\u2800" };
  assert.equal(exportAnsi({ ...frame, cols: 1, cells: [[blank]] }), "\x1b[48;2;7;8;12m\u2800\x1b[0m\n");

  const darkAnsi = exportAnsi(frame);
  assert.ok(darkAnsi.includes("\x1b[38;2;255;0;0;48;2;7;8;12m<"));
  assert.ok(darkAnsi.includes("\x1b[38;2;255;255;0;48;2;10;20;40m██"));
  // Occupied partial Chafa block whose bg matches canvas keeps explicit palette bg instead of ;49.
  assert.ok(darkAnsi.includes("\x1b[48;2;7;8;12m▀"));
  assert.ok(!darkAnsi.includes(";49"));
  const leadingBlank = exportAnsi({
    cols: 5,
    rows: 1,
    bgHex: "#07080c",
    cells: [[
      { kind: 1 as const, code: 0, char: " ", fg: [1, 2, 3] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 4 as const, code: 0x0f, char: "█", fg: [255, 0, 0] as [number, number, number], bg: [10, 20, 49] as [number, number, number], bgActive: true },
      { kind: 1 as const, code: 0, char: " ", fg: [4, 5, 6] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 4 as const, code: 0x0f, char: "█", fg: [255, 0, 0] as [number, number, number], bg: [10, 20, 149] as [number, number, number], bgActive: true },
      { kind: 1 as const, code: 0, char: " ", fg: [7, 8, 9] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
    ]],
  });
  assert.equal(
    leadingBlank,
    "\x1b[48;2;7;8;12m \x1b[38;2;255;0;0;48;2;10;20;49m█\x1b[48;2;7;8;12m \x1b[48;2;10;20;149m█\x1b[48;2;7;8;12m \x1b[0m\n"
  );

  const paperAnsi = exportAnsi({ ...frame, bgHex: "#F4F1EA" });
  assert.ok(paperAnsi.includes("\x1b[38;2;255;0;0;48;2;244;241;234m<"));

  // Direct-caller control stripping in TXT & HTML exports
  const ctrlFrame = {
    cols: 2,
    rows: 1,
    bgHex: "#07080c",
    cells: [[
      { kind: 1 as const, code: 1, char: "\x1b", fg: [255, 255, 255] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 1 as const, code: 2, char: "X", fg: [255, 255, 255] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
    ]],
  };
  assert.equal(exportTxt(ctrlFrame), " X\n");
  assert.ok(!exportHtml(ctrlFrame).includes("\x1b"));

  const svg = exportSvg(frame, 8, 12);
  assert.equal((svg.match(/<text /g) ?? []).length, 2);
  assert.ok(svg.includes('textLength="8.00" lengthAdjust="spacingAndGlyphs" fill="#ff0000">&lt;</text>'));
  assert.ok(svg.includes('x="24.00" y="6.0" textLength="8.00" lengthAdjust="spacingAndGlyphs" fill="#ff0000">A</text>'));
  assert.equal((svg.match(/<circle /g) ?? []).length, 2);
  // Exact geometry without +0.25 / +0.15 bleed into adjacent blank cells.
  assert.ok(svg.includes('width="16.00" height="12.00"'));
  assert.ok(svg.includes('width="4.00" height="6.00"'));
  assert.ok(svg.includes('shape-rendering="crispEdges"'));

  const bgMatchBlock = {
    cols: 1,
    rows: 1,
    bgHex: "#07080c",
    cells: [[{ kind: 4 as const, code: 0x0f, char: "█", fg: [7, 8, 12] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: true }]],
  };
  assert.equal((exportSvg(bgMatchBlock, 8, 12).match(/<rect /g) ?? []).length, 1);

  const wideFrame = {
    cols: 3,
    rows: 1,
    bgHex: "#07080c",
    cells: [[
      { kind: 1 as const, code: 1, char: "A", fg: [255, 255, 255] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 1 as const, code: 2, char: "界", fg: [255, 255, 255] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 1 as const, code: 1, char: "A", fg: [255, 255, 255] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
    ]],
  };
  const mixedSvg = exportSvg(wideFrame, 8, 12);
  assert.equal((mixedSvg.match(/<text /g) ?? []).length, 3);
  assert.ok(mixedSvg.includes('x="8.00" y="6.0" textLength="8.00" lengthAdjust="spacingAndGlyphs" fill="#ffffff">界</text>'));
  const kanaSvg = exportSvg({
    ...wideFrame,
    cells: [[
      wideFrame.cells[0][0],
      { ...wideFrame.cells[0][1], char: "\u{1b001}" },
      wideFrame.cells[0][2],
    ]],
  }, 8, 12);
  assert.equal((kanaSvg.match(/<text /g) ?? []).length, 3);

  const rtlFrame = {
    cols: 3,
    rows: 1,
    bgHex: "#07080c",
    cells: [[
      wideFrame.cells[0][0],
      { ...wideFrame.cells[0][1], char: "א" },
      { ...wideFrame.cells[0][2], char: "\u0301" },
    ]],
  };
  assert.equal((exportSvg(rtlFrame, 8, 12).match(/<text /g) ?? []).length, 3);
  const rtlHtml = exportHtml(rtlFrame);
  assert.ok(rtlHtml.includes('<span class="c" style="color:#ffffff">א</span>'));
  assert.ok(rtlHtml.includes('<span class="c" style="color:#ffffff">\u0301</span>'));
  assert.ok(rtlHtml.includes("unicode-bidi:isolate"));
  const wideHtml = exportHtml(wideFrame);
  assert.ok(wideHtml.includes('<span class="w" style="color:#ffffff"><i>界</i></span>'));
  assert.ok(wideHtml.includes('<span style="color:#ffffff">A</span>'));

  const astral = { ...wideFrame, cells: [["A", "😀", "\u{1f0a0}"].map(char => ({ ...wideFrame.cells[0][0], char }))] };
  assert.ok(exportSvg(astral).includes('textLength="8.00" lengthAdjust="spacingAndGlyphs" fill="#ffffff">😀</text>'));
  const astralHtml = exportHtml(astral);
  assert.ok(astralHtml.includes('<span class="w" style="color:#ffffff"><i>😀</i></span>'));
  assert.ok(astralHtml.includes('<span class="c" style="color:#ffffff">\u{1f0a0}</span>'));

  const brailleSvg = exportSvg({
    cols: 1,
    rows: 1,
    bgHex: "#07080c",
    cells: [[{ kind: 3 as const, code: 0x01 | 0x80, char: "\u2881", fg: [255, 255, 255] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false }]],
  }, 8, 16);
  assert.ok(brailleSvg.includes('cx="2.0" cy="2.0"'));
  assert.ok(brailleSvg.includes('cx="6.0" cy="14.0"'));

  // Full-block cells skip occluded cell-bg rects: 1 canvas + 1 full-block + 2 partial top quads = 4 rects
  assert.equal((svg.match(/<rect /g) ?? []).length, 4);

  const html = exportHtml(frame, "<script>alert(1)</script>");
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("font-variant-ligatures:none"));

  const credit = "A & B ---> <tag>\0";
  for (const out of [exportSvg(frame, 8, 12, credit), exportHtml(frame, undefined, credit)]) {
    assert.ok(out.includes("<!-- A &amp; B - - -&gt; &lt;tag&gt; -->"));
  }
  assert.ok(!svg.includes("<!--") && !html.includes("<!--"));
});

test("exportSvg handles 1920x1080 6px Blocks grid (444x145) without stack overflow", () => {
  const cols = 444;
  const rows = 145;
  const cells = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => ({
      kind: 4 as const,
      code: ((r + c) % 14) + 1,
      char: "▚",
      fg: [255, 128, 0] as [number, number, number],
      bg: [0, 0, 0] as [number, number, number],
      bgActive: false,
    }))
  );
  const svg = exportSvg({ cols, rows, bgHex: "#07080c", cells }, 4.32, 7.44);
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.endsWith("</svg>\n"));
});

test("only the current failed import or webcam request restores an empty startup scene", async () => {
  let rejectOld!: (err: Error) => void;
  let restores = 0;
  const engine: AsciiStudioEngine = Object.assign(Object.create(AsciiStudioEngine.prototype), {
    sourceToken: 0, activeWebcamId: 0, activeSource: "model3d", settings: { modelId: "head" },
    syncUniforms() {}, emitMeta() {},
    scene3d: {
      hasActiveObject: () => false,
      loadFile: () => new Promise<string>((_, reject) => { rejectOld = reject; }),
      loadBuiltin: async () => { restores++; return "head.glb"; },
    },
    media: {
      cancelPending() {},
      loadImageFile: async () => { throw new Error("bad image"); },
      startWebcam: async () => { throw new Error("denied"); },
    },
  });
  const old = engine.loadAnyFile(new File([], "old.glb"));
  assert.equal(engine.hasActiveSource(), false);
  await assert.rejects(engine.loadAnyFile(new File([], "bad.png")), /bad image/);
  assert.equal(restores, 1);
  await assert.rejects(engine.startWebcam(), /denied/);
  assert.equal(restores, 2);
  rejectOld(new Error("stale"));
  await assert.rejects(old, { name: "AbortError" });
  assert.equal(restores, 2);
});

test("MediaSourceController stops tracks on cancel before and after getUserMedia resolves and keeps video A alive when video B is superseded", async () => {
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevUrl = Object.getOwnPropertyDescriptor(globalThis, "URL");
  const stopped: number[] = [];
  const videos: Array<{
    src: string;
    srcObject: MediaStream | null;
    readyState: number;
    videoWidth: number;
    videoHeight: number;
    paused: boolean;
    released: boolean;
  }> = [];
  let urlSeq = 0;

  let resolveStream: ((s: MediaStream) => void) | null = null;
  let rejectStream: ((e: Error) => void) | null = null;
  const fakeStream = () =>
    ({
      getTracks: () => [{ stop: () => stopped.push(1) }],
    }) as unknown as MediaStream;

  const makeVideo = (readyState: number, hangPlay: boolean) => {
    const listeners = new Map<string, Set<() => void>>();
    const vid = {
      src: "",
      srcObject: null as MediaStream | null,
      muted: false,
      playsInline: false,
      loop: false,
      crossOrigin: "",
      readyState,
      videoWidth: readyState >= 2 ? 640 : 0,
      videoHeight: readyState >= 2 ? 360 : 0,
      paused: true,
      released: false,
      pause() {
        this.paused = true;
      },
      load() {},
      removeAttribute(attr: string) {
        if (attr === "src") {
          this.src = "";
          this.released = true;
        }
      },
      addEventListener: (ev: string, fn: () => void) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        listeners.get(ev)?.delete(fn);
      },
      play() {
        this.paused = false;
        return hangPlay ? new Promise<void>(() => {}) : Promise.resolve();
      },
    };
    videos.push(vid);
    return vid as unknown as HTMLVideoElement;
  };

  let videoBehavior: { readyState: number; hangPlay: boolean } = { readyState: 2, hangPlay: false };

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: () =>
          new Promise<MediaStream>((resolve, reject) => {
            resolveStream = resolve;
            rejectStream = reject;
          }),
      },
    },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: () => makeVideo(videoBehavior.readyState, videoBehavior.hangPlay) },
  });
  Object.defineProperty(globalThis, "URL", {
    configurable: true,
    value: {
      createObjectURL: () => `blob:test-${++urlSeq}`,
      revokeObjectURL: () => {},
    },
  });

  try {
    const ctrl = new MediaSourceController();

    // 1. Cancel before getUserMedia resolves
    const pending1 = ctrl.startWebcam();
    ctrl.clear();
    resolveStream!(fakeStream());
    await assert.rejects(() => pending1, { name: "AbortError" });
    assert.equal(stopped.length, 1);
    assert.equal(ctrl.getActive(), null);

    // 2. Cancel AFTER getUserMedia resolves while loadeddata never fires
    videoBehavior = { readyState: 0, hangPlay: false };
    const pending2 = ctrl.startWebcam();
    resolveStream!(fakeStream());
    await Promise.resolve();
    await Promise.resolve();
    ctrl.clear();
    await assert.rejects(() => pending2, { name: "AbortError" });
    assert.equal(stopped.length, 2);
    assert.equal(ctrl.getActive(), null);

    // 3. Late webcam permission denial after cancellation must reject with AbortError (no stale toast)
    const pendingDenied = ctrl.startWebcam();
    ctrl.cancelPending();
    rejectStream!(new DOMException("Permission denied", "NotAllowedError"));
    await assert.rejects(() => pendingDenied, { name: "AbortError" });

    // 4. Video A remains active and unreleased when Video B is superseded during play()
    videoBehavior = { readyState: 2, hangPlay: false };
    const fileA = new File(["a"], "a.mp4", { type: "video/mp4" });
    assert.equal(await ctrl.loadVideoFile(fileA), "a.mp4");
    const vidA = ctrl.getVideo();
    assert.equal(vidA?.paused, false);
    const recordA = videos[videos.length - 1];

    videoBehavior = { readyState: 2, hangPlay: true };
    const fileB = new File(["b"], "b.mp4", { type: "video/mp4" });
    const pendingB = ctrl.loadVideoFile(fileB);
    await Promise.resolve();
    ctrl.cancelPending();
    await assert.rejects(() => pendingB, { name: "AbortError" });
    assert.strictEqual(ctrl.getVideo(), vidA);
    assert.equal(recordA.released, false);
    assert.equal(videos[videos.length - 1].released, true);
    // Paused imports must complete without starting the hanging playback promise.
    assert.equal(await ctrl.loadVideoFile(fileB, undefined, () => false), "b.mp4");
    assert.equal(ctrl.getVideo()?.paused, true);
    // 5. Webcam track ending externally invokes onEnded disconnect callback
    videoBehavior = { readyState: 2, hangPlay: false };
    let endedCount = 0;
    const endListeners = new Set<() => void>();
    const liveStream = {
      getTracks: () => [{ stop: () => stopped.push(1) }],
      getVideoTracks: () => [{
        addEventListener: (_ev: string, fn: () => void) => endListeners.add(fn),
        removeEventListener: (_ev: string, fn: () => void) => endListeners.delete(fn),
      }],
    } as unknown as MediaStream;
    const camPromise = ctrl.startWebcam(undefined, () => { endedCount++; });
    resolveStream!(liveStream);
    assert.equal(await camPromise, "Webcam");
    for (const fn of Array.from(endListeners)) fn();
    assert.equal(endedCount, 1);
    assert.equal(ctrl.getActive(), null);
  } finally {
    if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
    if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
    if (prevUrl) Object.defineProperty(globalThis, "URL", prevUrl);
  }
});

test("MediaSourceController cancels pending image decode, clears URL, and ignores stale decode errors", async () => {
  const prevImg = Object.getOwnPropertyDescriptor(globalThis, "Image");
  const prevUrl = Object.getOwnPropertyDescriptor(globalThis, "URL");
  const revoked: string[] = [];
  let createdImg: { src: string; onload: (() => void) | null; onerror: (() => void) | null } | null = null;

  class FakeImage {
    crossOrigin = "";
    src = "";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      createdImg = this;
    }
  }

  Object.defineProperty(globalThis, "Image", { configurable: true, value: FakeImage });
  Object.defineProperty(globalThis, "URL", {
    configurable: true,
    value: {
      createObjectURL: () => "blob:img-1",
      revokeObjectURL: (u: string) => revoked.push(u),
    },
  });

  try {
    const ctrl = new MediaSourceController();
    const pending = ctrl.loadImageFile(new Blob(["img"], { type: "image/png" }), "slow.png");
    const staleErr = createdImg!.onerror;
    ctrl.cancelPending();
    assert.equal(createdImg!.src, "");
    assert.deepEqual(revoked, ["blob:img-1"]);
    staleErr?.();
    await assert.rejects(() => pending, { name: "AbortError" });

    // Zero-dimension image must reject without releasing active media.
    let loadedOk = false;
    class SizedImage {
      crossOrigin = "";
      src = "";
      naturalWidth = 10;
      naturalHeight = 10;
      complete = true;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        queueMicrotask(() => {
          if (!loadedOk) {
            loadedOk = true;
            this.onload?.();
          } else {
            this.naturalWidth = 0;
            this.naturalHeight = 0;
            this.onload?.();
          }
        });
      }
    }
    Object.defineProperty(globalThis, "Image", { configurable: true, value: SizedImage });
    assert.equal(await ctrl.loadImageFile(new Blob(["ok"], { type: "image/png" }), "ok.png"), "ok.png");
    await assert.rejects(
      () => ctrl.loadImageFile(new Blob(["zero"], { type: "image/svg+xml" }), "zero.svg"),
      /zero dimensions/i
    );
    assert.equal(ctrl.getActive()?.width, 10);
  } finally {
    if (prevImg) Object.defineProperty(globalThis, "Image", prevImg);
    if (prevUrl) Object.defineProperty(globalThis, "URL", prevUrl);
  }
});

test("recording split uses the contained canvas in both letterbox directions", () => {
  const host = { left: 10, top: 20, width: 400, height: 400 };
  const canvas = { width: 400, height: 800 };
  const engine = Object.assign(Object.create(AsciiStudioEngine.prototype), {
    host: { getBoundingClientRect: () => host },
    getCanvas: () => canvas,
    recordingActive: true,
  });
  assert.deepEqual(engine.getCanvasContentRect(), { left: 110, top: 20, width: 200, height: 400 });
  host.height = 1000;
  assert.deepEqual(engine.getCanvasContentRect(), { left: 10, top: 120, width: 400, height: 800 });
  engine.recordingActive = false;
  assert.deepEqual(engine.getCanvasContentRect(), host);
});

test("PNG text preserves original bytes and inserts a Latin-1, CRC-checked tEXt immediately before IEND", async () => {
  const png = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000049454e44ae426082", "hex"
  );
  const result = Buffer.from(embedPngTextChunk(png, "Copyright", "Café CC BY 4.0"));
  const start = png.length - 12;
  const length = result.readUInt32BE(start);
  const crcAt = start + 8 + length;
  assert.deepEqual(result.subarray(0, start), png.subarray(0, start));
  assert.equal(result.toString("latin1", start + 4, crcAt), "tEXtCopyright\0Café CC BY 4.0");
  assert.equal(result.readUInt32BE(crcAt), crc32(result.subarray(start + 4, crcAt)));
  assert.deepEqual(result.subarray(crcAt + 4), png.subarray(start));

  const capture = new Blob([png], { type: "image/png" });
  let builtin = true;
  const engine: AsciiStudioEngine = Object.assign(Object.create(AsciiStudioEngine.prototype), {
    activeSource: "model3d", activeSourceLabel: "head.glb",
    scene3d: { isBuiltinHead: () => builtin },
    renderer: { domElement: { toBlob: (done: BlobCallback) => done(capture) } },
  });
  const credited = engine.capturePngBlob();
  builtin = false; // Switch to a user model with the same filename while capture is pending.
  assert.ok((await (await credited).text()).includes("tEXtCopyright\0" + HEAD_CREDIT));
  assert.strictEqual(await engine.capturePngBlob(), capture);
});

test("WebM duration respects TimestampScale, replaces an existing float64 and skips unsafe layouts", async () => {
  const prefix = "1a45dfa3874282847765626d1853806701ffffffffffffff";
  const info = "1549a966872ad7b1831e8480"; // 2 ms per tick
  const media = "1654ae6b82ae801f43b675ffe78100a3858100008000";
  const webm = (hex: string) => new Blob([Buffer.from(hex, "hex")], { type: "video/webm;codecs=vp9" });
  const original = webm(prefix + info + media);
  const patched = await patchWebmDuration(original, 1500);
  const bytes = Buffer.from(await patched.arrayBuffer());
  const offset = (prefix.length + info.length) / 2;
  assert.equal(bytes[offset - 8], 0x92);
  assert.equal(bytes.toString("hex", offset, offset + 3), "448988");
  assert.equal(bytes.readDoubleBE(offset + 3), 750);
  assert.equal(bytes.toString("hex", offset + 11), media);
  const updated = await patchWebmDuration(patched, 2000);
  assert.equal(updated.size, patched.size);
  assert.equal(Buffer.from(await updated.arrayBuffer()).readDoubleBE(offset + 3), 1000);
  // A large Void pushes the next element header outside the first read window.
  const large = new Blob([original, Uint8Array.of(0xec, 0x30, 0, 0), new Uint8Array(1 << 20),
    Buffer.from("1f43b67583e78101", "hex")], { type: original.type });
  assert.equal((await patchWebmDuration(large, 2000)).size, large.size + 11);
  for (const hex of ["deadbeef", prefix + info.slice(0, -2), prefix + "114d9b7480" + info + media,
                     prefix + info + media + "1c53bb6b80", prefix + info + media.slice(0, -2)]) {
    const unsafe = webm(hex);
    assert.strictEqual(await patchWebmDuration(unsafe, 1000), unsafe);
  }
});

test("CanvasRecorder handles errors, delayed chunks, spontaneous stop, concurrent stop and abort", async () => {
  assert.equal(extensionForMime("video/mp4"), "mp4");
  assert.equal(extensionForMime("video/x-matroska"), "mkv");
  assert.equal(extensionForMime("video/webm;codecs=vp9"), "webm");
  const prevMR = Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder");
  let stoppedTracks = 0;
  let activeInstance: FakeMR | null = null;
  let deferOnStop = false;

  class FakeMR {
    static isTypeSupported = () => true;
    state: "inactive" | "recording" = "inactive";
    mimeType = "video/webm";
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onerror: (() => void) | null = null;
    onstop: (() => void) | null = null;
    constructor() {
      activeInstance = this;
    }
    start() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
      if (!deferOnStop) {
        this.ondataavailable?.({ data: new Blob(["ok"], { type: "video/webm" }) });
        this.onstop?.();
      }
    }
  }

  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: FakeMR });
  const fakeCanvas = {
    captureStream: () => ({ getTracks: () => [{ stop: () => { stoppedTracks++; } }] }),
  } as unknown as HTMLCanvasElement;

  try {
    const rec = new CanvasRecorder();
    const errs: Error[] = [];
    rec.start(fakeCanvas, 30, (err) => { errs.push(err); });
    activeInstance!.onerror?.();
    assert.equal(errs.length, 1);
    assert.ok(errs[0] instanceof Error);
    assert.equal(stoppedTracks, 1);

    rec.start(fakeCanvas, 30);
    const res = await rec.stop();
    assert.equal(res.ext, "webm");
    assert.equal(stoppedTracks, 2);

    // Async teardown window: concurrent stop() calls deduplicate while pending,
    // and abort() while stop() is awaiting onstop must settle stop() cleanly
    // without leaking queued data into a replacement recording.
    deferOnStop = true;
    rec.start(fakeCanvas, 30);
    const abortedInst = activeInstance!;
    const savedOnData = abortedInst.ondataavailable;
    const p1 = rec.stop();
    const p2 = rec.stop();
    assert.strictEqual(p1, p2);
    rec.abort();
    await assert.rejects(() => p1, { name: "AbortError" });
    assert.equal(stoppedTracks, 3);

    deferOnStop = false;
    rec.start(fakeCanvas, 30);
    savedOnData?.({ data: new Blob(["old"], { type: "video/webm" }) });
    const nextRes = await rec.stop();
    assert.equal(await nextRes.blob.text(), "ok");

    // The browser may report inactive before delivering its last chunk.
    rec.start(fakeCanvas);
    const inactive = activeInstance!;
    inactive.state = "inactive";
    inactive.ondataavailable?.({ data: new Blob(["first"]) });
    const pending = rec.stop();
    assert.strictEqual(rec.stop(), pending);
    setTimeout(() => {
      inactive.ondataavailable?.({ data: new Blob(["last"]) });
      inactive.onstop?.();
    }, 20);
    assert.equal(await (await pending).blob.text(), "firstlast");

    const trackCount = stoppedTracks;
    const spontaneous = new Promise<{ blob: Blob; ext: string }>((resolve, reject) => {
      rec.start(fakeCanvas, 30, reject, resolve);
    });
    activeInstance!.state = "inactive";
    activeInstance!.ondataavailable?.({ data: new Blob(["unexpected"]) });
    activeInstance!.onstop?.();
    const saved = await spontaneous;
    assert.equal(await saved.blob.text(), "unexpected");
    assert.equal(saved.ext, "webm");
    assert.equal(stoppedTracks, trackCount + 1);
    await assert.rejects(rec.stop(), /No active recording/);

    rec.start(fakeCanvas, 30, (err) => errs.push(err));
    activeInstance!.state = "inactive";
    activeInstance!.onstop?.();
    assert.match(errs[1].message, /captured no frames/);

    rec.start(fakeCanvas);
    activeInstance!.state = "inactive";
    const canceled = rec.stop();
    rec.abort();
    await assert.rejects(canceled, { name: "AbortError" });
    rec.start(fakeCanvas);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(await (await rec.stop()).blob.text(), "ok");

    // Synchronous throw inside stop() must not leave a stale rejected stopPromise behind.
    rec.start(fakeCanvas, 30);
    activeInstance!.stop = () => { throw new Error("sync stop boom"); };
    await assert.rejects(() => rec.stop(), /sync stop boom/);
    await assert.rejects(() => rec.stop(), /No active recording/);

    // Zero-byte recording must reject instead of claiming success.
    rec.start(fakeCanvas, 30);
    activeInstance!.stop = function () {
      this.state = "inactive";
      this.onstop?.();
    };
    await assert.rejects(() => rec.stop(), /captured no frames/);

    // Fallback recording (empty initial mimeType, unsupported candidates) derives type & ext from recorded chunks.
    FakeMR.isTypeSupported = () => false;
    rec.start(fakeCanvas, 30);
    activeInstance!.mimeType = "";
    activeInstance!.stop = function () {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["mkv"], { type: "video/x-matroska" }) });
      this.onstop?.();
    };
    const mkvRes = await rec.stop();
    assert.equal(mkvRes.ext, "mkv");
    assert.equal(mkvRes.blob.type, "video/x-matroska");

    // Recorder that accepts stop(), transitions to inactive, and drops final events must settle via watchdog.
    FakeMR.isTypeSupported = () => true;
    rec.start(fakeCanvas, 30);
    activeInstance!.ondataavailable?.({ data: new Blob(["partial"], { type: "video/webm" }) });
    activeInstance!.stop = function () {
      this.state = "inactive";
    };
    const hungRes = await rec.stop();
    assert.equal(await hungRes.blob.text(), "partial");
  } finally {
    if (prevMR) Object.defineProperty(globalThis, "MediaRecorder", prevMR);
    else Reflect.deleteProperty(globalThis, "MediaRecorder");
  }
});

test("Scene3DController keeps active object on empty geometry and VideoTexture disposal cancels rVFC", () => {
  const existing = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  const pivot = new THREE.Group();
  pivot.add(existing);
  const scene3d = Object.assign(Object.create(Scene3DController.prototype), {
    pivot,
    activeObject: existing,
    headCache: null,
  });
  const emptyGroup = new THREE.Group();
  assert.throws(
    () => (scene3d as unknown as { mountNormalized: (o: THREE.Object3D, s: number, p: boolean) => void }).mountNormalized(emptyGroup, 3.35, true),
    /no renderable 3D geometry/i
  );
  assert.strictEqual(scene3d.activeObject, existing);
  assert.strictEqual(pivot.children[0], existing);
  existing.geometry.dispose();
  (existing.material as THREE.Material).dispose();

  const cancelled: number[] = [];
  let nextHandle = 1;
  const origRvfc = () => nextHandle++;
  const fakeVid = {
    requestVideoFrameCallback: origRvfc,
    cancelVideoFrameCallback: (id: number) => cancelled.push(id),
  } as unknown as HTMLVideoElement & {
    requestVideoFrameCallback: (cb: VideoFrameRequestCallback) => number;
    cancelVideoFrameCallback: (id: number) => void;
  };
  const tex = (
    Object.create(AsciiStudioEngine.prototype) as unknown as {
      createManagedVideoTexture: (v: HTMLVideoElement) => THREE.VideoTexture;
    }
  ).createManagedVideoTexture(fakeVid);
  assert.deepEqual(cancelled, []);
  tex.dispose();
  assert.deepEqual(cancelled, [1]);
  assert.strictEqual(fakeVid.requestVideoFrameCallback, origRvfc);
});
