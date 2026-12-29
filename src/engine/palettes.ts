import type { PaletteId } from "./types";

export interface PaletteDef {
  id: PaletteId;
  label: string;
  bg: [number, number, number];
  bgHex: string;
  stops: Array<[number, number, number]>;
  smokeTint: [number, number, number];
  swatch: string;
  lightBackground?: boolean;
  useSourceColor?: boolean;
}

export const PALETTES: Record<PaletteId, PaletteDef> = {
  truecolor: {
    id: "truecolor",
    label: "True Color",
    bg: [7, 8, 12],
    bgHex: "#07080C",
    stops: [
      [18, 22, 34],
      [96, 132, 220],
      [245, 248, 255],
    ],
    smokeTint: [78, 108, 185],
    swatch: "linear-gradient(135deg,#38bdf8,#a855f7,#f97316)",
    useSourceColor: true,
  },
  studio: {
    id: "studio",
    label: "Ice",
    bg: [6, 9, 14],
    bgHex: "#06090E",
    stops: [
      [16, 44, 72],
      [56, 189, 248],
      [230, 248, 255],
    ],
    smokeTint: [34, 138, 198],
    swatch: "linear-gradient(135deg,#102c48,#38bdf8,#e6f8ff)",
  },
  orchid: {
    id: "orchid",
    label: "Orchid",
    bg: [11, 7, 16],
    bgHex: "#0B0710",
    stops: [
      [68, 24, 96],
      [214, 135, 235],
      [252, 242, 255],
    ],
    smokeTint: [152, 74, 192],
    swatch: "linear-gradient(135deg,#441860,#d687eb,#fcf2ff)",
  },
  phosphor: {
    id: "phosphor",
    label: "Phosphor",
    bg: [3, 9, 6],
    bgHex: "#030906",
    stops: [
      [10, 74, 42],
      [48, 240, 128],
      [218, 255, 228],
    ],
    smokeTint: [24, 168, 92],
    swatch: "linear-gradient(135deg,#0a4a2a,#30f080,#daffe4)",
  },
  amber: {
    id: "amber",
    label: "Amber",
    bg: [12, 8, 3],
    bgHex: "#0C0803",
    stops: [
      [112, 48, 6],
      [255, 166, 43],
      [255, 242, 200],
    ],
    smokeTint: [204, 114, 24],
    swatch: "linear-gradient(135deg,#703006,#ffa62b,#fff2c8)",
  },
  cyberpunk: {
    id: "cyberpunk",
    label: "Synth",
    bg: [8, 5, 18],
    bgHex: "#080512",
    stops: [
      [42, 20, 118],
      [244, 63, 164],
      [64, 236, 255],
    ],
    smokeTint: [182, 48, 176],
    swatch: "linear-gradient(135deg,#2a1476,#f43fa4,#40ecff)",
  },
  thermal: {
    id: "thermal",
    label: "Thermal",
    bg: [8, 6, 16],
    bgHex: "#080610",
    stops: [
      [28, 32, 168],
      [204, 42, 134],
      [255, 138, 32],
      [255, 250, 198],
    ],
    smokeTint: [152, 42, 132],
    swatch: "linear-gradient(135deg,#1c20a8,#cc2a86,#ff8a20,#fffac6)",
  },
  noir: {
    id: "noir",
    label: "Noir",
    bg: [5, 5, 7],
    bgHex: "#050507",
    stops: [
      [46, 48, 54],
      [168, 172, 180],
      [248, 249, 252],
    ],
    smokeTint: [120, 126, 138],
    swatch: "linear-gradient(135deg,#2e3036,#a8acb4,#f8f9fc)",
  },
  paper: {
    id: "paper",
    label: "Paper",
    bg: [244, 241, 234],
    bgHex: "#F4F1EA",
    stops: [
      [204, 198, 186],
      [88, 84, 78],
      [20, 18, 22],
    ],
    smokeTint: [160, 152, 138],
    swatch: "linear-gradient(135deg,#f4f1ea,#58544e,#141216)",
    lightBackground: true,
  },
};

export const PALETTE_LIST: PaletteDef[] = Object.values(PALETTES);

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/**
 * Pack exact palette stops (up to 4) without resampling so 3-stop palettes such as Synth
 * preserve their exact middle color in the fragment shader.
 */
export function packPaletteStops(stops: Array<[number, number, number]>): {
  count: number;
  stops: Array<[number, number, number]>;
} {
  const count = Math.max(1, Math.min(4, stops.length));
  const padded: Array<[number, number, number]> = [];
  for (let i = 0; i < 4; i++) {
    const s = stops[Math.min(i, count - 1)];
    padded.push([s[0] / 255, s[1] / 255, s[2] / 255]);
  }
  return { count, stops: padded };
}
