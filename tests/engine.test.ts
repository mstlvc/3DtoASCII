import test from "node:test";
import assert from "node:assert/strict";

import {
  brailleCharFromMask,
  MAX_GLYPHS,
  quadrantCharFromMask,
  resolveCharset,
} from "../src/engine/charsets.ts";
import { packPaletteStops, PALETTES, rgbToHex } from "../src/engine/palettes.ts";
import {
  CanvasRecorder,
  exportAnsi,
  exportHtml,
  exportSvg,
  exportTxt,
  extensionForMime,
  frameFromCellBuffers,
} from "../src/engine/exporter.ts";
import { MediaSourceController } from "../src/engine/media.ts";

test("resolveCharset dedupes, forces leading space, strips control/bidi/XML-illegal chars, and caps at MAX_GLYPHS", () => {
  assert.equal(resolveCharset("custom", "aaa"), " a");
  assert.equal(resolveCharset("custom", "   "), " .:-=+*#%@");
  assert.equal(resolveCharset("custom", "\x1b[31m\x00\x7f\x9b\u061c\u180e\u200b\u2028\u202e\uffffABaBA"), " [31mABa");
  assert.equal(resolveCharset("standard", "")[0], " ");
  const overlong = Array.from({ length: 140 }, (_, i) => String.fromCodePoint(0x21 + i)).join("");
  assert.equal(Array.from(resolveCharset("custom", overlong)).length, MAX_GLYPHS);
});

test("brailleCharFromMask and quadrantCharFromMask map and clamp every valid mask", () => {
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
  assert.equal(brailleCharFromMask(0x00), "\u2800");
  assert.equal(brailleCharFromMask(0x81), "\u2881");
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
      { kind: 1 as const, code: 3, char: "😀", fg: [255, 0, 0] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 3 as const, code: 0x09, char: "\u2809", fg: [0, 255, 0] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 4 as const, code: 0x0f, char: "█", fg: [255, 255, 0] as [number, number, number], bg: [10, 20, 40] as [number, number, number], bgActive: true },
      { kind: 4 as const, code: 0x0f, char: "█", fg: [255, 255, 0] as [number, number, number], bg: [10, 20, 40] as [number, number, number], bgActive: true },
      { kind: 4 as const, code: 0x03, char: "▀", fg: [255, 255, 0] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
    ]],
  };

  assert.equal(exportTxt(frame), "<  😀\u2809██▀\n");

  const darkAnsi = exportAnsi(frame);
  assert.ok(darkAnsi.includes("\x1b[38;2;255;0;0;49m<"));
  assert.ok(darkAnsi.includes("\x1b[38;2;255;255;0;48;2;10;20;40m██"));
  const leadingBlank = exportAnsi({
    cols: 3,
    rows: 1,
    bgHex: "#07080c",
    cells: [[
      { kind: 1 as const, code: 0, char: " ", fg: [1, 2, 3] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
      { kind: 4 as const, code: 0x0f, char: "█", fg: [255, 0, 0] as [number, number, number], bg: [10, 20, 40] as [number, number, number], bgActive: true },
      { kind: 1 as const, code: 0, char: " ", fg: [4, 5, 6] as [number, number, number], bg: [7, 8, 12] as [number, number, number], bgActive: false },
    ]],
  });
  assert.ok(leadingBlank.startsWith(" \x1b[38;2;255;0;0;48;2;10;20;40m█\x1b[49m \x1b[0m\n"));

  const paperAnsi = exportAnsi({ ...frame, bgHex: "#F4F1EA" });
  assert.ok(paperAnsi.includes("\x1b[38;2;255;0;0;48;2;244;241;234m<"));

  const svg = exportSvg(frame, 8, 12);
  assert.equal((svg.match(/<text /g) ?? []).length, 2);
  assert.ok(svg.includes('textLength="8.00" lengthAdjust="spacingAndGlyphs" fill="#ff0000">&lt;</text>'));
  assert.ok(svg.includes('textLength="8.00" lengthAdjust="spacingAndGlyphs" fill="#ff0000">😀</text>'));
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
  const wideHtml = exportHtml(wideFrame);
  assert.ok(wideHtml.includes('<span class="w" style="color:#ffffff"><i>界</i></span>'));
  assert.ok(wideHtml.includes('.w>i{display:inline-block;font-style:normal;font-size:0.62em'));
  assert.ok(wideHtml.includes('<span style="color:#ffffff">A</span>'));

  // Full-block cells skip occluded cell-bg rects: 1 canvas + 1 full-block + 2 partial top quads = 4 rects
  assert.equal((svg.match(/<rect /g) ?? []).length, 4);

  const html = exportHtml(frame, "<script>alert(1)</script>");
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("font-variant-ligatures:none"));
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
      paused: false,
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
      play: () => (hangPlay ? new Promise<void>(() => {}) : Promise.resolve()),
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
  } finally {
    if (prevImg) Object.defineProperty(globalThis, "Image", prevImg);
    if (prevUrl) Object.defineProperty(globalThis, "URL", prevUrl);
  }
});

test("CanvasRecorder surfaces unexpected onerror, cleans tracks, deduplicates stop(), and settles stop() on abort()", async () => {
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
    const p1 = rec.stop();
    const p2 = rec.stop();
    assert.strictEqual(p1, p2);
    rec.abort();
    await assert.rejects(() => p1, { name: "AbortError" });
    assert.equal(stoppedTracks, 3);

    deferOnStop = false;
    rec.start(fakeCanvas, 30);
    abortedInst.ondataavailable?.({ data: new Blob(["old"], { type: "video/webm" }) });
    const nextRes = await rec.stop();
    assert.equal(await nextRes.blob.text(), "ok");

    // Synchronous throw inside stop() must not leave a stale rejected stopPromise behind.
    rec.start(fakeCanvas, 30);
    activeInstance!.stop = () => { throw new Error("sync stop boom"); };
    await assert.rejects(() => rec.stop(), /sync stop boom/);
    await assert.rejects(() => rec.stop(), /No active recording/);
  } finally {
    if (prevMR) Object.defineProperty(globalThis, "MediaRecorder", prevMR);
  }
});
