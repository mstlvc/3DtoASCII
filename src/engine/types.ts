export type RenderMode = "shape" | "edge" | "braille" | "blocks" | "classic" | "matrix";

export type DitherMode = "none" | "bayer4" | "bayer8" | "ign";

export type PaletteId =
  | "truecolor"
  | "studio"
  | "orchid"
  | "phosphor"
  | "amber"
  | "cyberpunk"
  | "thermal"
  | "noir"
  | "paper";

export type CharsetId = "standard" | "dense" | "blocks" | "hex" | "binary" | "katakana" | "dots" | "custom";

export type SourceKind = "model3d" | "image" | "video" | "webcam";

export type BuiltinModelId = "head" | "torusKnot" | "gyroscope" | "helix" | "crystal";

export type LightingPresetId = "neon" | "studio" | "crimson" | "arctic" | "mono";

export interface AsciiSettings {
  mode: RenderMode;
  palette: PaletteId;
  charset: CharsetId;
  customChars: string;
  dither: DitherMode;
  cellSize: number;
  brightness: number;
  contrast: number;
  gamma: number;
  saturation: number;
  edgeStrength: number;
  edgeThreshold: number;
  dogSigma: number;
  smokeAura: number;
  glow: number;
  scanlines: number;
  bgTint: number;
  invert: boolean;
  flipX: boolean;
  showSourceSplit: number;
  trackMouse: boolean;
  autoOrbit: boolean;
  lightingPreset: LightingPresetId;
  modelId: BuiltinModelId;
  paused: boolean;
}

export interface StudioPreset {
  id: string;
  label: string;
  settings: Partial<AsciiSettings>;
}

export const DEFAULT_SETTINGS: AsciiSettings = {
  mode: "shape",
  palette: "truecolor",
  charset: "standard",
  customChars: " .:-=+*#%@",
  dither: "bayer4",
  cellSize: 10,
  brightness: 0.0,
  contrast: 1.08,
  gamma: 1.04,
  saturation: 1.28,
  edgeStrength: 0.65,
  edgeThreshold: 0.14,
  dogSigma: 1.2,
  smokeAura: 0.2,
  glow: 0.24,
  scanlines: 0.08,
  bgTint: 0.0,
  invert: false,
  flipX: false,
  showSourceSplit: 0,
  trackMouse: true,
  autoOrbit: false,
  lightingPreset: "neon",
  modelId: "head",
  paused: false,
};

// Base values reset deterministically whenever a preset is clicked so preset output never depends on edit history.
export const PRESET_RESET_FIELDS: Pick<
  AsciiSettings,
  | "mode"
  | "palette"
  | "charset"
  | "dither"
  | "cellSize"
  | "brightness"
  | "contrast"
  | "gamma"
  | "saturation"
  | "edgeStrength"
  | "edgeThreshold"
  | "dogSigma"
  | "smokeAura"
  | "glow"
  | "scanlines"
  | "bgTint"
  | "invert"
  | "lightingPreset"
> = {
  mode: DEFAULT_SETTINGS.mode,
  palette: DEFAULT_SETTINGS.palette,
  charset: DEFAULT_SETTINGS.charset,
  dither: DEFAULT_SETTINGS.dither,
  cellSize: DEFAULT_SETTINGS.cellSize,
  brightness: DEFAULT_SETTINGS.brightness,
  contrast: DEFAULT_SETTINGS.contrast,
  gamma: DEFAULT_SETTINGS.gamma,
  saturation: DEFAULT_SETTINGS.saturation,
  edgeStrength: DEFAULT_SETTINGS.edgeStrength,
  edgeThreshold: DEFAULT_SETTINGS.edgeThreshold,
  dogSigma: DEFAULT_SETTINGS.dogSigma,
  smokeAura: DEFAULT_SETTINGS.smokeAura,
  glow: DEFAULT_SETTINGS.glow,
  scanlines: DEFAULT_SETTINGS.scanlines,
  bgTint: DEFAULT_SETTINGS.bgTint,
  invert: DEFAULT_SETTINGS.invert,
  lightingPreset: DEFAULT_SETTINGS.lightingPreset,
};

export const STUDIO_PRESETS: StudioPreset[] = [
  {
    id: "prism-sculpt",
    label: "Prism",
    settings: {
      mode: "shape",
      palette: "truecolor",
      charset: "standard",
      dither: "bayer4",
      cellSize: 10,
      contrast: 1.08,
      gamma: 1.04,
      saturation: 1.28,
      edgeStrength: 0.65,
      edgeThreshold: 0.14,
      dogSigma: 1.2,
      smokeAura: 0.2,
      glow: 0.24,
      scanlines: 0.08,
      lightingPreset: "neon",
    },
  },
  {
    id: "acerola-edge",
    label: "Edge",
    settings: {
      mode: "edge",
      palette: "cyberpunk",
      charset: "standard",
      dither: "ign",
      cellSize: 10,
      contrast: 1.12,
      gamma: 1.02,
      edgeStrength: 0.95,
      edgeThreshold: 0.2,
      dogSigma: 1.5,
      smokeAura: 0.12,
      glow: 0.34,
      scanlines: 0.12,
      lightingPreset: "arctic",
    },
  },
  {
    id: "braille-hi",
    label: "Braille",
    settings: {
      mode: "braille",
      palette: "orchid",
      dither: "bayer8",
      cellSize: 11,
      contrast: 1.16,
      gamma: 1.0,
      edgeStrength: 0.35,
      edgeThreshold: 0.16,
      smokeAura: 0.06,
      glow: 0.2,
      scanlines: 0.05,
      lightingPreset: "studio",
    },
  },
  {
    id: "chafa-blocks",
    label: "Chafa",
    settings: {
      mode: "blocks",
      palette: "truecolor",
      dither: "bayer4",
      cellSize: 11,
      contrast: 1.08,
      saturation: 1.3,
      gamma: 1.0,
      smokeAura: 0.0,
      glow: 0.0,
      scanlines: 0.0,
      bgTint: 1.0,
      lightingPreset: "neon",
    },
  },
  {
    id: "vt100-amber",
    label: "VT100",
    settings: {
      mode: "classic",
      palette: "amber",
      charset: "dense",
      dither: "bayer4",
      cellSize: 10,
      contrast: 1.15,
      gamma: 0.98,
      smokeAura: 0.1,
      glow: 0.36,
      scanlines: 0.24,
      lightingPreset: "mono",
    },
  },
  {
    id: "matrix-rain",
    label: "Matrix",
    settings: {
      mode: "matrix",
      palette: "phosphor",
      charset: "katakana",
      dither: "none",
      cellSize: 11,
      contrast: 1.16,
      gamma: 1.0,
      edgeStrength: 0.72,
      edgeThreshold: 0.14,
      smokeAura: 0.2,
      glow: 0.38,
      scanlines: 0.14,
      lightingPreset: "mono",
    },
  },
  {
    id: "paper-ink",
    label: "Ink",
    settings: {
      mode: "shape",
      palette: "paper",
      charset: "standard",
      dither: "bayer8",
      cellSize: 10,
      contrast: 1.14,
      gamma: 1.02,
      edgeStrength: 0.78,
      edgeThreshold: 0.15,
      smokeAura: 0.0,
      glow: 0.0,
      scanlines: 0.0,
      invert: true,
      lightingPreset: "studio",
    },
  },
];

export interface GridMeta {
  cols: number;
  rows: number;
  fps: number;
  sourceLabel: string;
}
