import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AsciiStudioEngine, HEAD_CREDIT } from "../engine/renderer";
import { CHARSETS, MAX_GLYPHS } from "../engine/charsets";
import { PALETTE_LIST, PALETTES } from "../engine/palettes";
import { CanvasRecorder, downloadBlob } from "../engine/exporter";
import {
  DEFAULT_SETTINGS,
  PRESET_RESET_FIELDS,
  STUDIO_PRESETS,
  type AsciiSettings,
  type BuiltinModelId,
  type CharsetId,
  type DitherMode,
  type GridMeta,
  type RenderMode,
  type SourceKind,
} from "../engine/types";

const MODE_OPTIONS: Array<{ id: RenderMode; label: string }> = [
  { id: "shape", label: "Shape" },
  { id: "edge", label: "Edge" },
  { id: "braille", label: "Braille" },
  { id: "blocks", label: "Blocks" },
  { id: "classic", label: "Classic" },
  { id: "matrix", label: "Matrix" },
];

const MODEL_OPTIONS: Array<{ id: BuiltinModelId; label: string }> = [
  { id: "head", label: "Head" },
  { id: "torusKnot", label: "Knot" },
  { id: "gyroscope", label: "Gyro" },
  { id: "helix", label: "Helix" },
  { id: "crystal", label: "Shard" },
];

const DITHER_OPTIONS: Array<{ id: DitherMode; label: string }> = [
  { id: "none", label: "Off" },
  { id: "bayer4", label: "B4" },
  { id: "bayer8", label: "B8" },
  { id: "ign", label: "IGN" },
];

const LIGHT_OPTIONS: Array<{ id: AsciiSettings["lightingPreset"]; label: string }> = [
  { id: "neon", label: "Neon" },
  { id: "studio", label: "Studio" },
  { id: "crimson", label: "Warm" },
  { id: "arctic", label: "Arctic" },
  { id: "mono", label: "Mono" },
];

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function SliderField({
  label,
  value,
  min,
  max,
  step,
  format,
  inputRef,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
  inputRef?: React.RefObject<HTMLInputElement>;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div className="field-row">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        <span className="field-val">{format ? format(value) : value.toFixed(2)}</span>
      </div>
      <input
        ref={inputRef}
        id={id}
        type="range"
        className="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function getInitialSettings(): AsciiSettings {
  return typeof window !== "undefined" && window.matchMedia?.(REDUCED_MOTION).matches
    ? { ...DEFAULT_SETTINGS, paused: true }
    : DEFAULT_SETTINGS;
}

export default function StudioApp() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<AsciiStudioEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<CanvasRecorder | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const splitDragRef = useRef(false);
  const splitSliderRef = useRef<HTMLInputElement | null>(null);
  const presetDockRef = useRef<HTMLElement | null>(null);
  const stoppingRecRef = useRef(false);
  const playTokenRef = useRef(0);
  const toastKindRef = useRef<"mode" | "source" | "other">("other");
  const inspectorScrollRef = useRef<HTMLDivElement | null>(null);
  const inspectorId = useId();
  const charsetSelectId = useId();
  const customCharsId = useId();
  const ditherLabelId = useId();
  const lightLabelId = useId();

  const initialSettingsRef = useRef<AsciiSettings | null>(null);
  if (initialSettingsRef.current === null) {
    initialSettingsRef.current = getInitialSettings();
  }
  const [settings, setSettings] = useState<AsciiSettings>(initialSettingsRef.current);
  const pausedRef = useRef(settings.paused);
  const modeRef = useRef(settings.mode);
  const recordedHeadRef = useRef(false);
  const [splitRect, setSplitRect] = useState<ReturnType<AsciiStudioEngine["getCanvasContentRect"]> | null>(null);
  const splitVisible = settings.showSourceSplit > 0.005;
  const [activeBuiltinModel, setActiveBuiltinModel] = useState<BuiltinModelId | null>(DEFAULT_SETTINGS.modelId);
  const [activePreset, setActivePreset] = useState<string>("prism-sculpt");
  const [panelOpen, setPanelOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const [uiVisible, setUiVisible] = useState(true);
  const [sourceKind, setSourceKind] = useState<SourceKind>("model3d");
  const [meta, setMeta] = useState<GridMeta>({ cols: 0, rows: 0, fps: 0, sourceLabel: "head.glb" });
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<{
    msg: string;
    error?: boolean;
    sticky?: boolean;
    action?: { label: string; onClick: () => void };
  } | null>(null);
  const [recording, setRecording] = useState(false);
  const [recSecs, setRecSecs] = useState(0);
  const [videoTime, setVideoTime] = useState({ cur: 0, dur: 0, paused: false });
  const [webglError, setWebglError] = useState<string | null>(null);
  const [inspectorHasMore, setInspectorHasMore] = useState(false);

  const scheduleToastClear = useCallback((ms: number) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  const pauseToastClear = useCallback(() => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const showToast = useCallback(
    (
      msg: string,
      error = false,
      kind: "mode" | "source" | "other" = "other",
      action?: { label: string; onClick: () => void },
      sticky = false
    ) => {
      toastKindRef.current = kind;
      setToast({ msg, error, sticky, action });
      pauseToastClear();
      if (!sticky) {
        const durationMs = action ? 5500 : error ? 3600 : 2600;
        scheduleToastClear(durationMs);
      }
    },
    [pauseToastClear, scheduleToastClear]
  );

  const clearToastByKind = useCallback((kind: "mode" | "source") => {
    if (toastKindRef.current !== kind) return;
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    toastKindRef.current = "other";
    setToast(null);
  }, []);

  const clearModeToast = useCallback(() => clearToastByKind("mode"), [clearToastByKind]);
  const clearSourceToast = useCallback(() => clearToastByKind("source"), [clearToastByKind]);

  const patch = useCallback(
    (partial: Partial<AsciiSettings>) => {
      if (partial.mode !== undefined) clearModeToast();
      setSettings((prev) => ({ ...prev, ...partial }));
      setActivePreset("");
    },
    [clearModeToast]
  );

  const getRecorder = useCallback((): CanvasRecorder => {
    if (!recorderRef.current) recorderRef.current = new CanvasRecorder();
    return recorderRef.current;
  }, []);

  // Mount WebGL2 engine once with clean fallback UI when WebGL is unavailable.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    try {
      const engine = new AsciiStudioEngine(host, initialSettingsRef.current ?? DEFAULT_SETTINGS, {
        onMeta: (m) => setMeta(m),
        onError: (msg, sticky) => showToast(msg, true, "other", undefined, sticky),
        onContextRestored: () => showToast("WebGL restored"),
      });
      engineRef.current = engine;
      setWebglError(null);
      return () => {
        engine.dispose();
        engineRef.current = null;
      };
    } catch (err) {
      setWebglError(
        err instanceof Error
          ? err.message
          : "WebGL could not be initialized in this browser. Enable hardware acceleration or try a Chromium/Firefox/Safari build."
      );
      return undefined;
    }
  }, [showToast]);

  // Sync settings to engine
  useLayoutEffect(() => {
    pausedRef.current = settings.paused;
    modeRef.current = settings.mode;
    engineRef.current?.updateSettings(settings);
  }, [settings]);

  useEffect(() => {
    if (recording && sourceKind === "model3d" && activeBuiltinModel === "head") {
      recordedHeadRef.current = true;
    }
  }, [recording, sourceKind, activeBuiltinModel]);

  // Let engine suppress periodic FPS meta emits while UI chrome is hidden
  useEffect(() => {
    engineRef.current?.setUiVisible(uiVisible);
  }, [uiVisible]);

  // Synchronously resize and repaint before the browser paints when layout changes
  useLayoutEffect(() => {
    engineRef.current?.resize();
  }, [panelOpen, uiVisible]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const engine = engineRef.current;
    if (!splitVisible || !host || !engine) return;
    const measure = () => setSplitRect(engine.getCanvasContentRect());
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(host);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [splitVisible, panelOpen, uiVisible, recording]);

  // Track video playback clock when a video file is loaded (skip redundant renders when unchanged).
  useEffect(() => {
    if (sourceKind !== "video") return;
    const id = window.setInterval(() => {
      const vid = engineRef.current?.media.getVideo();
      if (!vid) return;
      const cur = Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
      const dur = Number.isFinite(vid.duration) ? vid.duration : 0;
      const paused = vid.paused;
      setVideoTime((prev) =>
        Math.abs(prev.cur - cur) < 0.05 && prev.dur === dur && prev.paused === paused
          ? prev
          : { cur, dur, paused }
      );
    }, 150);
    return () => window.clearInterval(id);
  }, [sourceKind]);

  // Clean up timers and active recordings on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      recorderRef.current?.abort();
    };
  }, []);

  const syncOverflow = useCallback(() => {
    const dock = presetDockRef.current;
    if (dock) {
      dock.dataset.moreRight = dock.scrollLeft + dock.clientWidth < dock.scrollWidth - 2 ? "true" : "false";
    }
    const scroller = inspectorScrollRef.current;
    if (scroller) {
      const container = scroller.clientHeight < scroller.scrollHeight - 2 ? scroller : scroller.parentElement;
      if (container) {
        setInspectorHasMore(container.scrollTop + container.clientHeight < container.scrollHeight - 4);
      } else {
        setInspectorHasMore(false);
      }
    } else {
      setInspectorHasMore(false);
    }
  }, []);

  useEffect(() => {
    const raf = window.requestAnimationFrame(syncOverflow);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncOverflow) : null;
    if (ro && presetDockRef.current) ro.observe(presetDockRef.current);
    if (ro && inspectorScrollRef.current) {
      ro.observe(inspectorScrollRef.current);
      if (inspectorScrollRef.current.parentElement) ro.observe(inspectorScrollRef.current.parentElement);
    }
    window.addEventListener("resize", syncOverflow);
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener("resize", syncOverflow);
    };
  }, [panelOpen, uiVisible, settings.mode, settings.palette, settings.charset, sourceKind, syncOverflow]);

  const handleFile = useCallback(
    async (file: File) => {
      const engine = engineRef.current;
      if (!engine) return;
      try {
        const res = await engine.loadAnyFile(file);
        playTokenRef.current++;
        setSourceKind(res.kind);
        if (res.kind === "model3d") setActiveBuiltinModel(null);
        const vid = res.kind === "video" ? engine.media.getVideo() : null;
        if (vid && pausedRef.current) vid.pause();
        const vidPaused = vid ? vid.paused : false;
        const vidDur = vid && Number.isFinite(vid.duration) ? vid.duration : 0;
        if (vidPaused) setSettings((prev) => ({ ...prev, paused: true }));
        setVideoTime({ cur: 0, dur: vidDur, paused: vidPaused });
        showToast(
          res.kind === "video" && vidPaused
            ? `Loaded ${res.label} — click Play to start`
            : `Loaded ${res.label}`,
          false,
          "source"
        );
      } catch (err) {
        if (isAbortError(err)) return;
        const message = err instanceof Error ? err.message : "Failed to load file.";
        const keptView = sourceKind !== "model3d" || engine.hasActiveSource();
        showToast(keptView ? `${message} Kept current view.` : message, true);
      }
    },
    [showToast, sourceKind]
  );

  // Drag & drop + clipboard image paste
  useEffect(() => {
    let dragDepth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      setDragging(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      setDragging(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) void handleFile(file);
    };
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            engineRef.current
              ?.loadImageBlob(blob, "clipboard.png")
              .then(() => {
                playTokenRef.current++;
                setSourceKind("image");
                showToast("Loaded pasted image", false, "source");
              })
              .catch((err) => {
                if (isAbortError(err)) return;
                showToast("Could not load pasted image", true);
              });
            return;
          }
        }
      }
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, [handleFile, showToast]);

  const setPausedState = useCallback(
    (nextPaused: boolean) => {
      const token = ++playTokenRef.current;
      const vid = engineRef.current?.media.getVideo();
      if (vid && sourceKind === "video") {
        if (nextPaused) {
          vid.pause();
          setSettings((prev) => ({ ...prev, paused: true }));
          setVideoTime((vt) => ({ ...vt, paused: true }));
        } else {
          setSettings((prev) => ({ ...prev, paused: false }));
          setVideoTime((vt) => ({ ...vt, paused: false }));
          void vid.play().catch((err) => {
            if (
              playTokenRef.current !== token ||
              engineRef.current?.media.getVideo() !== vid ||
              isAbortError(err)
            ) {
              return;
            }
            setSettings((prev) => ({ ...prev, paused: true }));
            setVideoTime((vt) => ({ ...vt, paused: true }));
            showToast(err instanceof Error ? `Playback failed: ${err.message}` : "Playback blocked — click Play.", true);
          });
        }
        return;
      }
      setSettings((prev) => ({ ...prev, paused: nextPaused }));
    },
    [showToast, sourceKind]
  );

  useEffect(() => {
    const preference = window.matchMedia?.(REDUCED_MOTION);
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setPausedState(true);
    };
    preference?.addEventListener("change", onChange);
    return () => preference?.removeEventListener("change", onChange);
  }, [setPausedState]);

  const applyPreset = (id: string) => {
    const p = STUDIO_PRESETS.find((x) => x.id === id);
    if (!p) return;
    clearModeToast();
    // Reset tone/effect fields deterministically so presets never depend on prior edits.
    setSettings((prev) => ({
      ...prev,
      ...PRESET_RESET_FIELDS,
      ...p.settings,
    }));
    setActivePreset(id);
  };

  const selectModel = async (id: BuiltinModelId) => {
    try {
      await engineRef.current?.selectBuiltinModel(id);
      playTokenRef.current++;
      clearSourceToast();
      setSourceKind("model3d");
      setActiveBuiltinModel(id);
      setSettings((prev) => ({ ...prev, modelId: id }));
    } catch (err) {
      if (isAbortError(err)) return;
      showToast(err instanceof Error ? err.message : "Could not load model", true);
    }
  };

  const stopWebcam = useCallback(() => {
    playTokenRef.current++;
    engineRef.current?.stopMediaReturnTo3D();
    setSourceKind("model3d");
    showToast("Returned to 3D model", false, "source");
  }, [showToast]);

  const toggleWebcam = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (sourceKind === "webcam") {
      stopWebcam();
      return;
    }
    try {
      await engine.startWebcam(() => {
        playTokenRef.current++;
        engine.retireDisconnectedWebcam();
        setSourceKind("model3d");
        showToast("Webcam disconnected — returned to 3D model.", true, "source");
      });
      playTokenRef.current++;
      setSourceKind("webcam");
      showToast(engine.media.getVideo()?.paused ? "Webcam paused" : "Webcam live", false, "source");
    } catch (err) {
      if (isAbortError(err)) return;
      showToast(err instanceof Error ? err.message : "Webcam permission denied", true);
    }
  };

  const copyHeadCredit = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(HEAD_CREDIT);
      showToast("Copied CC BY 4.0 credit");
    } catch {
      showToast("Clipboard unavailable — credit linked in panel", true);
    }
  }, [showToast]);

  const copyExport = async (fmt: "txt" | "ansi") => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const out = engine.exportCurrent(fmt);
      await navigator.clipboard.writeText(out);
      const isHead = sourceKind === "model3d" && activeBuiltinModel === "head";
      showToast(
        isHead
          ? `Copied ${fmt.toUpperCase()} — Head: Payam Tavakoli (CC BY 4.0)`
          : `Copied ${fmt.toUpperCase()} (${out.length.toLocaleString()} chars)`,
        false,
        "other",
        isHead ? { label: "Copy credit", onClick: () => void copyHeadCredit() } : undefined
      );
    } catch {
      showToast("Clipboard unavailable — use download instead", true);
    }
  };

  const downloadExport = async (fmt: "txt" | "ansi" | "svg" | "html" | "png") => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const stem = `model2ascii-${settings.mode}-${Date.now()}`;
      if (fmt === "png") {
        const blob = await engine.capturePngBlob();
        downloadBlob(blob, `${stem}.png`);
      } else {
        const text = engine.exportCurrent(fmt);
        const ext = fmt === "ansi" ? "ans" : fmt;
        const mime =
          fmt === "svg"
            ? "image/svg+xml;charset=utf-8"
            : fmt === "html"
              ? "text/html;charset=utf-8"
              : "text/plain;charset=utf-8";
        downloadBlob(text, `${stem}.${ext}`, mime);
      }
      const extLabel = fmt === "ansi" ? "ans" : fmt;
      const needsCreditToast = (fmt === "txt" || fmt === "ansi") && sourceKind === "model3d" && activeBuiltinModel === "head";
      showToast(
        needsCreditToast ? `Saved .${extLabel} — Head: Payam Tavakoli (CC BY 4.0)` : `Saved .${extLabel}`,
        false,
        "other",
        needsCreditToast ? { label: "Copy credit", onClick: () => void copyHeadCredit() } : undefined
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Export failed", true);
    }
  };

  const toggleRecording = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const resetRecording = () => {
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      engine.setRecordingActive(false);
      setRecording(false);
      setRecSecs(0);
    };
    const saveRecording = ({ blob, ext }: { blob: Blob; ext: string }) => {
      const usedHead = recordedHeadRef.current;
      recordedHeadRef.current = false;
      resetRecording();
      try {
        downloadBlob(blob, `model2ascii-${modeRef.current}-${Date.now()}.${ext}`);
        showToast(
          usedHead ? `Saved .${ext} — Head: Payam Tavakoli (CC BY 4.0)` : `Saved .${ext} video`,
          false,
          "other",
          usedHead ? { label: "Copy credit", onClick: () => void copyHeadCredit() } : undefined
        );
      } catch {
        showToast("Could not save recording.", true);
      }
    };
    const recordingFailed = (err: unknown) => {
      recordedHeadRef.current = false;
      resetRecording();
      if (!isAbortError(err)) showToast(err instanceof Error ? err.message : "Recording failed", true);
    };
    if (recording) {
      if (stoppingRecRef.current) return;
      stoppingRecRef.current = true;
      try {
        engine.flushFrame();
        saveRecording(await getRecorder().stop());
      } catch (err) {
        recordingFailed(err);
      } finally {
        stoppingRecRef.current = false;
      }
      return;
    }
    try {
      recordedHeadRef.current = sourceKind === "model3d" && activeBuiltinModel === "head";
      engine.setRecordingActive(true);
      getRecorder().start(engine.getCanvas(), 30, recordingFailed, saveRecording);
      setRecording(true);
      setRecSecs(0);
      recTimerRef.current = window.setInterval(() => setRecSecs((s) => s + 1), 1000);
      showToast("Recording video…");
    } catch (err) {
      recordedHeadRef.current = false;
      engine.setRecordingActive(false);
      showToast(err instanceof Error ? err.message : "Recording not supported", true);
    }
  };

  const updateSplitFromClientX = useCallback(
    (clientX: number) => {
      const rect = engineRef.current?.getCanvasContentRect();
      if (!rect?.width) return;
      const ratio = Math.max(0.01, Math.min(0.99, (clientX - rect.left) / rect.width));
      patch({ showSourceSplit: Math.round(ratio * 100) / 100 });
    },
    [patch]
  );

  if (webglError) {
    return (
      <div className="webgl-fallback" role="alert">
        <h1>WebGL Unavailable</h1>
        <p>{webglError}</p>
      </div>
    );
  }

  const palDef = PALETTES[settings.palette];
  const isLight = Boolean(palDef.lightBackground);
  const showCharset = settings.mode !== "braille" && settings.mode !== "blocks";
  const showDither = settings.mode !== "matrix";
  const showEdgeStrength = settings.mode !== "blocks" && settings.mode !== "classic";
  const showEdgeThreshold = settings.mode === "edge" || settings.mode === "matrix";
  const showGlow = settings.mode !== "blocks" && !isLight;

  return (
    <div className={`studio-root${isLight ? " light-canvas" : ""}${panelOpen && uiVisible ? " bottom-panel" : ""}`}>
      <div
        ref={hostRef}
        className={`viewport-host${recording ? " recording" : ""}`}
        role="region"
        tabIndex={0}
        aria-label="ASCII viewport — focus for shortcuts: 1-6 modes, Space pause, R reset, H hide UI, arrows orbit, plus and minus zoom"
        onPointerDown={(e) => {
          e.currentTarget.focus({ preventScroll: true });
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.code === "Space") {
            e.preventDefault();
            const vid = sourceKind === "video" ? engineRef.current?.media.getVideo() : null;
            const curPaused = vid ? vid.paused : settings.paused;
            setPausedState(!curPaused);
            return;
          }
          if (e.key === "h" || e.key === "H") {
            setUiVisible((v) => !v);
            return;
          }
          if (e.key === "r" || e.key === "R") {
            if (sourceKind !== "model3d") return;
            engineRef.current?.resetCamera();
            showToast("Camera reset");
            return;
          }
          if (["1", "2", "3", "4", "5", "6"].includes(e.key)) {
            const idx = parseInt(e.key, 10) - 1;
            const m = MODE_OPTIONS[idx];
            if (m) {
              patch({ mode: m.id });
              showToast(`Mode: ${m.label}`, false, "mode");
            }
            return;
          }
          if (sourceKind !== "model3d") return;
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            engineRef.current?.nudgeCamera(0.14, 0, 1);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            engineRef.current?.nudgeCamera(-0.14, 0, 1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            engineRef.current?.nudgeCamera(0, -0.1, 1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            engineRef.current?.nudgeCamera(0, 0.1, 1);
          } else if (e.key === "+" || e.key === "=") {
            e.preventDefault();
            engineRef.current?.nudgeCamera(0, 0, 0.9);
          } else if (e.key === "-" || e.key === "_") {
            e.preventDefault();
            engineRef.current?.nudgeCamera(0, 0, 1.1);
          }
        }}
      />

      {splitVisible && splitRect && (
        <div
          className="split-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Drag to adjust source split"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(settings.showSourceSplit * 100)}
          tabIndex={0}
          style={{
            left: splitRect.left + splitRect.width * settings.showSourceSplit,
            top: splitRect.top,
            height: splitRect.height,
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            splitDragRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!splitDragRef.current) return;
            e.stopPropagation();
            updateSplitFromClientX(e.clientX);
          }}
          onPointerUp={(e) => {
            if (!splitDragRef.current) return;
            splitDragRef.current = false;
            e.stopPropagation();
            e.currentTarget.releasePointerCapture(e.pointerId);
          }}
          onPointerCancel={() => {
            splitDragRef.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "Home") {
              e.preventDefault();
              const next = e.key === "Home" ? 0 : Math.max(0, Math.round((settings.showSourceSplit - 0.02) * 100) / 100);
              patch({ showSourceSplit: next });
              if (next <= 0.005) {
                window.requestAnimationFrame(() => (splitSliderRef.current ?? hostRef.current)?.focus({ preventScroll: true }));
              }
            } else if (e.key === "ArrowRight" || e.key === "End") {
              e.preventDefault();
              patch({ showSourceSplit: e.key === "End" ? 1 : Math.min(1, Math.round((settings.showSourceSplit + 0.02) * 100) / 100) });
            }
          }}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf,.obj,.stl,image/*,video/*"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFile(file);
          e.target.value = "";
        }}
      />

      {!uiVisible && (
        <div className="ui-restore-bar">
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              setUiVisible(true);
              window.requestAnimationFrame(() => hostRef.current?.focus({ preventScroll: true }));
            }}
          >
            <span className="label-desktop">Show UI (H)</span>
            <span className="label-mobile">Show UI</span>
          </button>
          {recording && (
            <button type="button" className="icon-btn rec" onClick={() => void toggleRecording()}>
              Stop {formatClock(recSecs)}
            </button>
          )}
          {sourceKind === "webcam" && (
            <button type="button" className="icon-btn rec" onClick={stopWebcam}>
              Stop Cam
            </button>
          )}
        </div>
      )}

      {uiVisible && (
        <>
          <header className="topbar">
            <div className="topbar-group">
              <div className="brand-chip">
                <span className="brand-glyph">#/</span>
                <h1 className="brand-name">Model2ASCII</h1>
              </div>
              <div className="meta-chip" title={`${meta.sourceLabel} — ${meta.cols}×${meta.rows} at ${meta.fps} fps`}>
                <strong>{meta.sourceLabel}</strong>
                <span className="meta-sep">|</span>
                <span>
                  {meta.cols}×{meta.rows}
                </span>
                <span className="meta-sep">|</span>
                <span>{meta.fps} fps</span>
              </div>
            </div>

            <div className="topbar-group">
              <button
                type="button"
                className="icon-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <span className="label-desktop">Open file</span>
                <span className="label-mobile">Open</span>
              </button>
              <button
                type="button"
                className={`icon-btn${recording ? " rec" : ""}`}
                aria-pressed={recording}
                onClick={() => void toggleRecording()}
              >
                {recording ? `Stop ${formatClock(recSecs)}` : "Rec"}
              </button>
              <button
                type="button"
                className={`icon-btn${panelOpen ? " active" : ""}`}
                aria-expanded={panelOpen}
                aria-controls={panelOpen ? inspectorId : undefined}
                aria-label={panelOpen ? "Panel — hide controls" : "Panel — show controls"}
                onClick={() => setPanelOpen((v) => !v)}
              >
                Panel
              </button>
            </div>
          </header>

          {sourceKind === "video" && (
            <div className={`video-bar${panelOpen ? " with-panel" : ""}`}>
              <button
                type="button"
                className="action-btn"
                onClick={() => setPausedState(!videoTime.paused)}
              >
                {videoTime.paused ? "Play" : "Pause"}
              </button>
              <input
                type="range"
                className="range"
                aria-label="Video playback position"
                min={0}
                max={videoTime.dur || 1}
                disabled={!videoTime.dur}
                step={0.05}
                value={Math.min(videoTime.cur, videoTime.dur)}
                onChange={(e) => {
                  const next = parseFloat(e.target.value);
                  const vid = engineRef.current?.media.getVideo();
                  if (vid) vid.currentTime = next;
                  setVideoTime((prev) => ({ ...prev, cur: next }));
                }}
              />
              <span className="video-time">
                {formatClock(videoTime.cur)} / {videoTime.dur ? formatClock(videoTime.dur) : "--:--"}
              </span>
            </div>
          )}

          <nav
            ref={presetDockRef}
            className={`preset-dock${panelOpen ? " with-panel" : ""}`}
            aria-label="Studio presets"
            onScroll={syncOverflow}
          >
            {STUDIO_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`preset-btn${activePreset === p.id ? " active" : ""}`}
                aria-pressed={activePreset === p.id}
                onClick={() => applyPreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </nav>

          {panelOpen && (
            <aside
              id={inspectorId}
              className="inspector"
              aria-label="ASCII controls"
              data-more-below={inspectorHasMore ? "true" : "false"}
              onScroll={syncOverflow}
            >
              <div ref={inspectorScrollRef} className="inspector-scroll" onScroll={syncOverflow}>
                <section className="section">
                  <h2 className="section-title">Source</h2>
                  <div className="seg-grid cols-5" role="group" aria-label="Built-in 3D models">
                    {MODEL_OPTIONS.map((m) => {
                      const active = sourceKind === "model3d" && activeBuiltinModel === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className={`seg-btn${active ? " active" : ""}`}
                          aria-pressed={active}
                          onClick={() => void selectModel(m.id)}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="action-row">
                    <button
                      type="button"
                      className="action-btn"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Drop / Upload
                    </button>
                    <button
                      type="button"
                      className={`action-btn${sourceKind === "webcam" ? " danger" : ""}`}
                      aria-pressed={sourceKind === "webcam"}
                      onClick={() => void toggleWebcam()}
                    >
                      {sourceKind === "webcam" ? "Stop Cam" : "Webcam"}
                    </button>
                    <button
                      type="button"
                      className="action-btn"
                      onClick={() => {
                        setUiVisible(false);
                        hostRef.current?.focus({ preventScroll: true });
                      }}
                    >
                      Hide UI
                    </button>
                  </div>
                  <SliderField
                    label="Source / ASCII split"
                    inputRef={splitSliderRef}
                    value={settings.showSourceSplit}
                    min={0}
                    max={1}
                    step={0.01}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => patch({ showSourceSplit: v })}
                  />
                  {settings.showSourceSplit > 0.005 && (
                    <div className="hint-line">Split applies to preview, PNG, and Video; text exports convert the full frame.</div>
                  )}
                  {sourceKind !== "video" && (
                    <div className="action-row" style={{ gridTemplateColumns: "1fr" }}>
                      <button
                        type="button"
                        className={`action-btn${settings.paused ? " primary" : ""}`}
                        onClick={() => setPausedState(!settings.paused)}
                      >
                        {settings.paused ? "Resume Motion" : "Pause Motion"}
                      </button>
                    </div>
                  )}
                  {sourceKind === "model3d" && (
                    <div className="toggle-grid">
                      <button
                        type="button"
                        className={`seg-btn${settings.trackMouse ? " active" : ""}`}
                        aria-pressed={settings.trackMouse}
                        onClick={() => patch({ trackMouse: !settings.trackMouse })}
                      >
                        Track Mouse
                      </button>
                      <button
                        type="button"
                        className={`seg-btn${settings.autoOrbit ? " active" : ""}`}
                        aria-pressed={settings.autoOrbit}
                        onClick={() => patch({ autoOrbit: !settings.autoOrbit })}
                      >
                        Auto Orbit
                      </button>
                    </div>
                  )}
                </section>

                <section className="section">
                  <h2 className="section-title">Renderer</h2>
                  <div className="seg-grid" role="group" aria-label="Render modes">
                    {MODE_OPTIONS.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`seg-btn${settings.mode === m.id ? " active" : ""}`}
                        aria-pressed={settings.mode === m.id}
                        onClick={() => patch({ mode: m.id })}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {showCharset && (
                    <>
                      <label htmlFor={charsetSelectId} className="sr-only">
                        Character set
                      </label>
                      <select
                        id={charsetSelectId}
                        className="select"
                        value={settings.charset}
                        onChange={(e) => patch({ charset: e.target.value as CharsetId })}
                      >
                        {Object.entries(CHARSETS).map(([id, def]) => (
                          <option key={id} value={id}>
                            {def.label}
                          </option>
                        ))}
                        <option value="custom">Custom charset</option>
                      </select>
                      {settings.charset === "custom" && (
                        <>
                          <label htmlFor={customCharsId} className="sr-only">
                            Custom characters
                          </label>
                          <input
                            id={customCharsId}
                            type="text"
                            maxLength={MAX_GLYPHS}
                            className="text-input"
                            value={settings.customChars}
                            placeholder=" .:-=+*#%@"
                            onChange={(e) => patch({ customChars: e.target.value })}
                          />
                        </>
                      )}
                    </>
                  )}

                  {showDither && (
                    <div className="field-row">
                      <div className="field-head">
                        <span id={ditherLabelId}>Dithering</span>
                      </div>
                      <div className="seg-grid cols-4" role="group" aria-labelledby={ditherLabelId}>
                        {DITHER_OPTIONS.map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            className={`seg-btn${settings.dither === d.id ? " active" : ""}`}
                            aria-pressed={settings.dither === d.id}
                            onClick={() => patch({ dither: d.id })}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <SliderField
                    label="Cell size"
                    value={settings.cellSize}
                    min={6}
                    max={24}
                    step={1}
                    format={(v) => `${v}px`}
                    onChange={(v) => patch({ cellSize: v })}
                  />
                </section>

                <section className="section">
                  <h2 className="section-title">Color &amp; Tone</h2>
                  <div className="swatch-grid" role="group" aria-label="Color palettes">
                    {PALETTE_LIST.map((pal) => (
                      <button
                        key={pal.id}
                        type="button"
                        className={`swatch-btn${settings.palette === pal.id ? " active" : ""}`}
                        aria-pressed={settings.palette === pal.id}
                        onClick={() => patch({ palette: pal.id })}
                      >
                        <span className="swatch-dot" style={{ background: pal.swatch }} />
                        <span>{pal.label}</span>
                      </button>
                    ))}
                  </div>

                  {sourceKind === "model3d" && (
                    <div className="field-row">
                      <div className="field-head">
                        <span id={lightLabelId}>3D light rig</span>
                      </div>
                      <div className="seg-grid cols-5" role="group" aria-labelledby={lightLabelId}>
                        {LIGHT_OPTIONS.map((l) => (
                          <button
                            key={l.id}
                            type="button"
                            className={`seg-btn${settings.lightingPreset === l.id ? " active" : ""}`}
                            aria-pressed={settings.lightingPreset === l.id}
                            onClick={() => patch({ lightingPreset: l.id })}
                          >
                            {l.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <SliderField
                    label="Contrast"
                    value={settings.contrast}
                    min={0.5}
                    max={2.4}
                    step={0.02}
                    onChange={(v) => patch({ contrast: v })}
                  />
                  <SliderField
                    label="Gamma"
                    value={settings.gamma}
                    min={0.4}
                    max={2.0}
                    step={0.02}
                    onChange={(v) => patch({ gamma: v })}
                  />
                  <SliderField
                    label="Brightness"
                    value={settings.brightness}
                    min={-0.35}
                    max={0.35}
                    step={0.01}
                    onChange={(v) => patch({ brightness: v })}
                  />
                  {palDef.useSourceColor && (
                    <SliderField
                      label="Saturation"
                      value={settings.saturation}
                      min={0}
                      max={2.2}
                      step={0.05}
                      onChange={(v) => patch({ saturation: v })}
                    />
                  )}
                  <SliderField
                    label="Cell tint"
                    value={settings.bgTint}
                    min={0}
                    max={1}
                    step={0.02}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => patch({ bgTint: v })}
                  />

                  <div className="toggle-grid">
                    <button
                      type="button"
                      className={`seg-btn${settings.invert ? " active" : ""}`}
                      aria-pressed={settings.invert}
                      onClick={() => patch({ invert: !settings.invert })}
                    >
                      Invert
                    </button>
                    <button
                      type="button"
                      className={`seg-btn${settings.flipX ? " active" : ""}`}
                      aria-pressed={settings.flipX}
                      onClick={() => patch({ flipX: !settings.flipX })}
                    >
                      Flip H
                    </button>
                  </div>
                </section>

                <section className="section">
                  <h2 className="section-title">Edges &amp; Atmosphere</h2>
                  {showEdgeStrength && (
                    <>
                      <SliderField
                        label="Edge strength"
                        value={settings.edgeStrength}
                        min={0}
                        max={1.5}
                        step={0.02}
                        onChange={(v) => patch({ edgeStrength: v })}
                      />
                      <SliderField
                        label="DoG sigma"
                        value={settings.dogSigma}
                        min={0.7}
                        max={3.0}
                        step={0.05}
                        onChange={(v) => patch({ dogSigma: v })}
                      />
                    </>
                  )}
                  {showEdgeThreshold && (
                    <SliderField
                      label="Edge threshold"
                      value={settings.edgeThreshold}
                      min={0.03}
                      max={0.35}
                      step={0.01}
                      onChange={(v) => patch({ edgeThreshold: v })}
                    />
                  )}
                  <SliderField
                    label="Smoke aura"
                    value={settings.smokeAura}
                    min={0}
                    max={1}
                    step={0.02}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => patch({ smokeAura: v })}
                  />
                  {showGlow && (
                    <SliderField
                      label="Glow"
                      value={settings.glow}
                      min={0}
                      max={1}
                      step={0.02}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => patch({ glow: v })}
                    />
                  )}
                  <SliderField
                    label="Scanlines"
                    value={settings.scanlines}
                    min={0}
                    max={1}
                    step={0.02}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => patch({ scanlines: v })}
                  />
                  <div className="hint-line">
                    Drop <code>.glb</code>, <code>.obj</code>, <code>.stl</code>, image, or video anywhere. Paste image with{" "}
                    <kbd>Ctrl+V</kbd>. Focus viewport for keys: <kbd>1–6</kbd> modes, <kbd>H</kbd> hide UI, <kbd>R</kbd>{" "}
                    reset, <kbd>Space</kbd> pause, arrows orbit. Head model:{" "}
                    <a
                      href="https://sketchfab.com/3d-models/sci-fi-head-low-poly-e472fa3f74cf4ccf9266687b376c1789"
                      target="_blank"
                      rel="noreferrer"
                      className="credit-link"
                    >
                      Payam Tavakoli (CC BY 4.0)
                    </a>
                    {" · "}
                    <a href={`${import.meta.env.BASE_URL}THIRD_PARTY_NOTICES.txt`} target="_blank" rel="noreferrer" className="credit-link">
                      Notices
                    </a>
                    .
                  </div>
                </section>
              </div>

              <footer className="inspector-footer" role="region" aria-label="Export">
                <div className="footer-head">
                  <span className="section-title" style={{ margin: 0 }}>
                    Export
                  </span>
                  <div className="copy-pair">
                    <button type="button" className="action-btn primary compact" onClick={() => void copyExport("txt")}>
                      Copy TXT
                    </button>
                    <button type="button" className="action-btn primary compact" onClick={() => void copyExport("ansi")}>
                      Copy ANSI
                    </button>
                  </div>
                </div>
                <div className="export-grid">
                  <button type="button" className="action-btn" onClick={() => void downloadExport("png")}>
                    PNG
                  </button>
                  <button type="button" className="action-btn" onClick={() => void downloadExport("svg")}>
                    SVG
                  </button>
                  <button type="button" className="action-btn" onClick={() => void downloadExport("html")}>
                    HTML
                  </button>
                  <button type="button" className="action-btn" onClick={() => void downloadExport("txt")}>
                    TXT
                  </button>
                  <button type="button" className="action-btn" onClick={() => void downloadExport("ansi")}>
                    .ANS
                  </button>
                  <button
                    type="button"
                    className={`action-btn${recording ? " danger" : ""}`}
                    aria-pressed={recording}
                    onClick={() => void toggleRecording()}
                  >
                    {recording ? "Stop" : "Video"}
                  </button>
                </div>
                {sourceKind === "model3d" && activeBuiltinModel === "head" && (
                  <div className="hint-line">
                    Head render (CC BY 4.0):{" "}
                    <button type="button" className="credit-copy-btn" onClick={() => void copyHeadCredit()}>
                      Copy credit
                    </button>
                  </div>
                )}
              </footer>
            </aside>
          )}
        </>
      )}

      {dragging && (
        <div className="drop-overlay">
          <h2>Drop to convert to ASCII</h2>
          <p>Supports .glb, .gltf, .obj, .stl, PNG, JPG, WebP, GIF, MP4, WebM</p>
        </div>
      )}

      {toast && (
        <div
          className={`toast${toast.error ? " error" : ""}${!uiVisible ? " compact-corner" : ""}${toast.action ? " has-action" : ""}`}
          role={toast.error ? "alert" : "status"}
          aria-live={toast.error ? "assertive" : "polite"}
          onMouseEnter={toast.action && !toast.sticky ? pauseToastClear : undefined}
          onMouseLeave={toast.action && !toast.sticky ? () => scheduleToastClear(2600) : undefined}
          onFocusCapture={toast.action && !toast.sticky ? pauseToastClear : undefined}
          onBlurCapture={toast.action && !toast.sticky ? () => scheduleToastClear(2600) : undefined}
        >
          <span>{toast.msg}</span>
          {toast.action && (
            <button type="button" className="toast-action" onClick={toast.action.onClick}>
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
