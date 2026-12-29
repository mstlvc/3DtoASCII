import * as THREE from "three";
import {
  ATLAS_CELL_H,
  ATLAS_CELL_W,
  ATLAS_PAD,
  buildGlyphAtlasAndLookup,
  EDGE_CHARS,
  MAX_GLYPHS,
  resolveCharset,
} from "./charsets";
import { packPaletteStops, PALETTES } from "./palettes";
import { Scene3DController } from "./scene3d";
import { MediaSourceController } from "./media";
import {
  embedPngTextChunk,
  exportAnsi,
  exportHtml,
  exportSvg,
  exportTxt,
  frameFromCellBuffers,
  type AsciiFrame,
} from "./exporter";
import type { AsciiSettings, GridMeta, RenderMode, SourceKind } from "./types";

export const HEAD_CREDIT =
  '"Sci Fi Head Low Poly" by Payam Tavakoli (https://sketchfab.com/3d-models/sci-fi-head-low-poly-e472fa3f74cf4ccf9266687b376c1789), licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Modified: normalized, centered, and re-lit/shaded in Model2ASCII.';

const MODE_INDEX: Record<RenderMode, number> = {
  shape: 0,
  edge: 1,
  braille: 2,
  blocks: 3,
  classic: 4,
  matrix: 5,
};

const DITHER_INDEX: Record<AsciiSettings["dither"], number> = {
  none: 0,
  bayer4: 1,
  bayer8: 2,
  ign: 3,
};

const QUAD_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const GLSL_COLOR_HELPERS = `
  /* ACES Filmic adapted from three.js r160 (MIT) and selfshadow/ltc_code (permissive copyright notice in THIRD_PARTY_NOTICES.txt). */
  vec3 RRTAndODTFit(vec3 v) {
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
  }

  vec3 acesToneMap(vec3 color) {
    const mat3 ACESInputMat = mat3(
      vec3(0.59719, 0.07600, 0.02840),
      vec3(0.35458, 0.90834, 0.13383),
      vec3(0.04823, 0.01566, 0.83777)
    );
    const mat3 ACESOutputMat = mat3(
      vec3( 1.60475, -0.10208, -0.00327),
      vec3(-0.53108,  1.10813, -0.07276),
      vec3(-0.07367, -0.00605,  1.07602)
    );
    color *= 0.68 / 0.6;
    color = ACESInputMat * color;
    color = RRTAndODTFit(color);
    color = ACESOutputMat * color;
    return clamp(color, 0.0, 1.0);
  }

  vec3 linearToSrgb(vec3 c) {
    vec3 safe = max(c, vec3(0.0));
    vec3 lo = safe * 12.92;
    vec3 hi = 1.055 * pow(max(safe, vec3(0.00001)), vec3(1.0 / 2.4)) - 0.055;
    return mix(lo, hi, step(vec3(0.0031308), safe));
  }
`;

// Shared sampling, tone-mapping, ACES, sRGB, DoG & dither helpers for Pass 1 (cell grid).
const CELL_FRAG = `
  precision highp float;

  varying vec2 vUv;

  uniform sampler2D uSource;
  uniform sampler2D uShapeData;
  uniform vec2 uCellGrid;
  uniform vec4 uMediaRect;
  uniform float uGlyphCount;
  uniform float uTime;

  uniform int uMode;
  uniform int uDither;
  uniform int uUseSourceColor;
  uniform int uInvert;
  uniform int uFlipX;
  uniform int uIsLinearSource;
  uniform int uLightBg;
  uniform int uOutPass;
  uniform int uStopCount;

  uniform vec3 uBg;
  uniform vec3 uStop0;
  uniform vec3 uStop1;
  uniform vec3 uStop2;
  uniform vec3 uStop3;

  uniform float uBrightness;
  uniform float uContrast;
  uniform float uGamma;
  uniform float uSaturation;
  uniform float uEdgeStrength;
  uniform float uEdgeThreshold;
  uniform float uDogSigma;
  uniform float uBgTint;

  ${GLSL_COLOR_HELPERS}

  /* Hash without Sine by David Hoskins (MIT). See THIRD_PARTY_NOTICES.txt. */
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float bayer2(vec2 a) {
    a = floor(a);
    return fract(a.x * 0.5 + mod(a.y, 2.0) * 0.75);
  }

  float bayer4(vec2 p) {
    return (bayer2(0.5 * p) * 0.25 + bayer2(p) + 0.03125);
  }

  float bayer8(vec2 p) {
    return (bayer4(0.5 * p) * 0.25 + bayer2(p));
  }

  /* Interleaved Gradient Noise by Jorge Jimenez (SIGGRAPH 2014). See THIRD_PARTY_NOTICES.txt. */
  float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  float ditherAt(vec2 coord) {
    if (uDither == 1) return clamp(bayer4(coord), 0.0, 0.999) - 0.5;
    if (uDither == 2) return clamp(bayer8(coord), 0.0, 0.999) - 0.5;
    if (uDither == 3) return ign(coord) - 0.5;
    return 0.0;
  }

  vec3 gradeColor(vec3 c) {
    c = clamp((c - 0.5) * uContrast + 0.5 + uBrightness, 0.0, 1.0);
    c = pow(max(c, vec3(0.00001)), vec3(1.0 / max(uGamma, 0.2)));
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return clamp(mix(vec3(l), c, uSaturation), 0.0, 1.0);
  }

  bool inMedia(vec2 uv) {
    return uv.x >= uMediaRect.x && uv.x <= uMediaRect.x + uMediaRect.z &&
           uv.y >= uMediaRect.y && uv.y <= uMediaRect.y + uMediaRect.w;
  }

  vec4 sampleSrcRgba(vec2 uv) {
    vec2 mUv = (uv - uMediaRect.xy) / max(uMediaRect.zw, vec2(0.0001));
    vec2 s = clamp(mUv, vec2(0.0), vec2(1.0));
    if (uFlipX == 1) s.x = 1.0 - s.x;
    vec4 tex = texture2D(uSource, s);
    vec3 col = tex.rgb;
    if (uIsLinearSource == 1) {
      vec3 straight = tex.a > 0.001 ? col / tex.a : vec3(0.0);
      col = tex.a > 0.001 ? linearToSrgb(acesToneMap(straight)) : vec3(0.0);
    }
    return vec4(col, tex.a);
  }

  vec3 sampleSrcRaw(vec2 uv) {
    vec4 tex = sampleSrcRgba(uv);
    return mix(uBg, tex.rgb, tex.a);
  }

  float sampleAlphaMax(vec2 center, vec2 span) {
    vec2 d = span * 0.35;
    float a0 = sampleSrcRgba(center + vec2(-d.x, -d.y)).a;
    float a1 = sampleSrcRgba(center + vec2( d.x, -d.y)).a;
    float a2 = sampleSrcRgba(center + vec2(-d.x,  d.y)).a;
    float a3 = sampleSrcRgba(center + vec2( d.x,  d.y)).a;
    return max(max(a0, a1), max(a2, a3));
  }

  vec3 sampleArea(vec2 center, vec2 span) {
    vec2 d = span * 0.25;
    vec3 c0 = sampleSrcRaw(center + vec2(-d.x, -d.y));
    vec3 c1 = sampleSrcRaw(center + vec2( d.x, -d.y));
    vec3 c2 = sampleSrcRaw(center + vec2(-d.x,  d.y));
    vec3 c3 = sampleSrcRaw(center + vec2( d.x,  d.y));
    return gradeColor((c0 + c1 + c2 + c3) * 0.25);
  }

  float lumOf(vec3 c) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return uInvert == 1 ? 1.0 - l : l;
  }

  vec3 rampColor(float t) {
    t = clamp(t, 0.0, 1.0);
    if (uStopCount <= 1) return uStop0;
    if (uStopCount == 2) return mix(uStop0, uStop1, t);
    if (uStopCount == 3) {
      if (t < 0.5) return mix(uStop0, uStop1, t * 2.0);
      return mix(uStop1, uStop2, (t - 0.5) * 2.0);
    }
    if (t < 0.3333) return mix(uStop0, uStop1, t * 3.0);
    if (t < 0.6667) return mix(uStop1, uStop2, (t - 0.3333) * 3.0);
    return mix(uStop2, uStop3, (t - 0.6667) * 3.0);
  }

  void main() {
    vec2 cellIdx = floor(vUv * uCellGrid);
    vec2 cellSizeUv = 1.0 / uCellGrid;
    vec2 cellCenter = (cellIdx + 0.5) * cellSizeUv;

    float cellAlpha = sampleAlphaMax(cellCenter, cellSizeUv);
    if (!inMedia(cellCenter) || (uMode != 5 && cellAlpha < 0.05)) {
      if (uOutPass == 0) gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
      else gl_FragColor = vec4(uBg, 0.0);
      return;
    }

    vec3 srcCenter = sampleArea(cellCenter, cellSizeUv);
    float centerLum = lumOf(srcCenter);

    // 3x3 Sobel + configurable two-scale DoG approximation for crisp contours
    vec2 st = cellSizeUv * max(0.7, uDogSigma);
    float l00 = lumOf(gradeColor(sampleSrcRaw(cellCenter + vec2(-st.x,  st.y))));
    float l10 = lumOf(gradeColor(sampleSrcRaw(cellCenter + vec2( 0.0,   st.y))));
    float l20 = lumOf(gradeColor(sampleSrcRaw(cellCenter + vec2( st.x,  st.y))));
    float l01 = lumOf(gradeColor(sampleSrcRaw(cellCenter + vec2(-st.x,  0.0))));
    float l21 = lumOf(gradeColor(sampleSrcRaw(cellCenter + vec2( st.x,  0.0))));
    float l02 = lumOf(gradeColor(sampleSrcRaw(cellCenter + vec2(-st.x, -st.y))));
    float l12 = lumOf(gradeColor(sampleSrcRaw(cellCenter + vec2( 0.0,  -st.y))));
    float l22 = lumOf(gradeColor(sampleSrcRaw(cellCenter + vec2( st.x, -st.y))));
    float gx = -l00 - 2.0 * l01 - l02 + l20 + 2.0 * l21 + l22;
    float gy = -l00 - 2.0 * l10 - l20 + l02 + 2.0 * l12 + l22;
    float edgeMag = clamp(sqrt(gx * gx + gy * gy) * 0.25, 0.0, 1.0);
    float blurWide = (l00 + l10 + l20 + l01 + l21 + l02 + l12 + l22) * 0.125;
    float dog = max(0.0, centerLum - blurWide);
    float dogBoost = dog * uEdgeStrength * 0.72;

    float dither = ditherAt(cellIdx);
    vec3 fgCol = uUseSourceColor == 1 ? srcCenter : rampColor(centerLum);
    vec3 bgCol = uBg;
    float bgActive = 0.0;
    float code = 0.0;
    float kind = 1.0; // 0=empty, 1=atlas, 2=edgeAtlas, 3=braille, 4=quadrant
    float fgBoost = 1.0;

    // ─── Mode 2: True 2x4 Unicode Braille bitmask (0..255) ───
    if (uMode == 2) {
      kind = 3.0;
      float mask = 0.0;
      vec3 sumOn = vec3(0.0);
      float cntOn = 0.0;
      for (int row = 0; row < 4; row++) {
        for (int col = 0; col < 2; col++) {
          vec2 subOff = vec2((float(col) + 0.5) / 2.0 - 0.5, 0.5 - (float(row) + 0.5) / 4.0);
          vec2 subUv = cellCenter + subOff * cellSizeUv;
          vec3 subRgb = sampleArea(subUv, cellSizeUv * vec2(0.5, 0.25));
          float sLum = lumOf(subRgb) + dogBoost * 0.28 + ditherAt(cellIdx * vec2(2.0, 4.0) + vec2(float(col), float(row))) * 0.34;
          if (sLum > 0.28) {
            float bit = 0.0;
            if (col == 0 && row == 0) bit = 1.0;
            else if (col == 0 && row == 1) bit = 2.0;
            else if (col == 0 && row == 2) bit = 4.0;
            else if (col == 1 && row == 0) bit = 8.0;
            else if (col == 1 && row == 1) bit = 16.0;
            else if (col == 1 && row == 2) bit = 32.0;
            else if (col == 0 && row == 3) bit = 64.0;
            else bit = 128.0;
            mask += bit;
            sumOn += subRgb;
            cntOn += 1.0;
          }
        }
      }
      code = mask;
      if (cntOn > 0.0) {
        vec3 avgOn = sumOn / cntOn;
        fgCol = uUseSourceColor == 1 ? avgOn : rampColor(lumOf(avgOn));
      }
      if (uBgTint > 0.001 && (uLightBg == 0 || cntOn > 0.0)) {
        bgCol = mix(uBg, fgCol, uBgTint * 0.24);
        bgActive = 1.0;
      }
    }
    // ─── Mode 3: True Chafa 2x2 Quadrant Blocks with dual best-fit colors ───
    else if (uMode == 3) {
      kind = 4.0;
      vec2 subSpan = cellSizeUv * 0.5;
      vec3 qTL = sampleArea(cellCenter + vec2(-0.25,  0.25) * cellSizeUv, subSpan);
      vec3 qTR = sampleArea(cellCenter + vec2( 0.25,  0.25) * cellSizeUv, subSpan);
      vec3 qBL = sampleArea(cellCenter + vec2(-0.25, -0.25) * cellSizeUv, subSpan);
      vec3 qBR = sampleArea(cellCenter + vec2( 0.25, -0.25) * cellSizeUv, subSpan);

      float lTL = clamp(lumOf(qTL) + dither * 0.08, 0.0, 1.0);
      float lTR = clamp(lumOf(qTR) + dither * 0.08, 0.0, 1.0);
      float lBL = clamp(lumOf(qBL) + dither * 0.08, 0.0, 1.0);
      float lBR = clamp(lumOf(qBR) + dither * 0.08, 0.0, 1.0);

      vec3 qTLd = clamp((uInvert == 1 ? 1.0 - qTL : qTL) + dither * 0.08, 0.0, 1.0);
      vec3 qTRd = clamp((uInvert == 1 ? 1.0 - qTR : qTR) + dither * 0.08, 0.0, 1.0);
      vec3 qBLd = clamp((uInvert == 1 ? 1.0 - qBL : qBL) + dither * 0.08, 0.0, 1.0);
      vec3 qBRd = clamp((uInvert == 1 ? 1.0 - qBR : qBR) + dither * 0.08, 0.0, 1.0);

      vec3 cTL = uUseSourceColor == 1 ? qTLd : rampColor(lTL);
      vec3 cTR = uUseSourceColor == 1 ? qTRd : rampColor(lTR);
      vec3 cBL = uUseSourceColor == 1 ? qBLd : rampColor(lBL);
      vec3 cBR = uUseSourceColor == 1 ? qBRd : rampColor(lBR);

      vec3 pA = cTL;
      vec3 pB = cTR;
      vec3 diff = cTL - cTR;
      float maxD2 = dot(diff, diff);
      diff = cTL - cBL; if (dot(diff, diff) > maxD2) { maxD2 = dot(diff, diff); pA = cTL; pB = cBL; }
      diff = cTL - cBR; if (dot(diff, diff) > maxD2) { maxD2 = dot(diff, diff); pA = cTL; pB = cBR; }
      diff = cTR - cBL; if (dot(diff, diff) > maxD2) { maxD2 = dot(diff, diff); pA = cTR; pB = cBL; }
      diff = cTR - cBR; if (dot(diff, diff) > maxD2) { maxD2 = dot(diff, diff); pA = cTR; pB = cBR; }
      diff = cBL - cBR; if (dot(diff, diff) > maxD2) { maxD2 = dot(diff, diff); pA = cBL; pB = cBR; }

      float lMean = (lTL + lTR + lBL + lBR) * 0.25;
      if (maxD2 < 0.003) {
        vec3 avg = (cTL + cTR + cBL + cBR) * 0.25;
        code = 15.0;
        fgCol = avg;
        bgCol = uBg;
        bgActive = (uLightBg == 1 && lMean < 0.04) ? 0.0 : 1.0;
      } else {
        vec3 axis = pB - pA;
        vec3 mid = (pA + pB) * 0.5;
        float mask = 0.0;
        vec3 fgSum = vec3(0.0);
        vec3 bgSum = vec3(0.0);
        float fgN = 0.0;
        float bgN = 0.0;
        if (dot(cTL - mid, axis) >= 0.0) { mask += 1.0; fgSum += cTL; fgN += 1.0; } else { bgSum += cTL; bgN += 1.0; }
        if (dot(cTR - mid, axis) >= 0.0) { mask += 2.0; fgSum += cTR; fgN += 1.0; } else { bgSum += cTR; bgN += 1.0; }
        if (dot(cBL - mid, axis) >= 0.0) { mask += 4.0; fgSum += cBL; fgN += 1.0; } else { bgSum += cBL; bgN += 1.0; }
        if (dot(cBR - mid, axis) >= 0.0) { mask += 8.0; fgSum += cBR; fgN += 1.0; } else { bgSum += cBR; bgN += 1.0; }
        code = mask;
        fgCol = fgN > 0.0 ? fgSum / fgN : uBg;
        bgCol = bgN > 0.0 ? mix(uBg, bgSum / bgN, clamp(0.15 + uBgTint * 0.85, 0.0, 1.0)) : uBg;
        bgActive = 1.0;
      }
      if (uLightBg == 1 && max(max(lTL, lTR), max(lBL, lBR)) < 0.03) {
        kind = 0.0;
        code = 0.0;
        bgActive = 0.0;
      }
    }
    // ─── Mode 0 (Shape 6D), 1 (Edge DoG+Sobel), 4 (Classic), 5 (Matrix) ───
    else {
      float effectiveLum = uMode == 4 ? centerLum : clamp(centerLum + dogBoost * 0.85, 0.0, 1.0);
      float edgeHit = uMode == 4 ? 0.0 : step(uEdgeThreshold, max(edgeMag, dog * 1.45)) * step(0.08, uEdgeStrength);

      if (uMode == 1 && edgeHit > 0.5) {
        kind = 2.0;
        float ang = mod(degrees(atan(gy, gx)) + 180.0, 180.0);
        float eIdx = 3.0;
        if (ang < 22.5 || ang >= 157.5) eIdx = 0.0;
        else if (ang < 67.5) eIdx = 1.0;
        else if (ang < 112.5) eIdx = 2.0;
        code = eIdx;
        fgBoost = 1.15;
      } else if (uMode == 0) {
        kind = 1.0;
        // Area-filtered 6D staggered-circle sampling matching charsets.ts exactly.
        vec2 cSpan = cellSizeUv * 0.36;
        vec3 sA = clamp(vec3(
          lumOf(sampleArea(cellCenter + (vec2(0.28, 0.76) - 0.5) * cellSizeUv, cSpan)),
          lumOf(sampleArea(cellCenter + (vec2(0.72, 0.84) - 0.5) * cellSizeUv, cSpan)),
          lumOf(sampleArea(cellCenter + (vec2(0.28, 0.46) - 0.5) * cellSizeUv, cSpan))
        ) + dogBoost * 0.35 + dither * 0.16, 0.0, 1.0);
        vec3 sB = clamp(vec3(
          lumOf(sampleArea(cellCenter + (vec2(0.72, 0.54) - 0.5) * cellSizeUv, cSpan)),
          lumOf(sampleArea(cellCenter + (vec2(0.28, 0.16) - 0.5) * cellSizeUv, cSpan)),
          lumOf(sampleArea(cellCenter + (vec2(0.72, 0.24) - 0.5) * cellSizeUv, cSpan))
        ) + dogBoost * 0.35 + dither * 0.16, 0.0, 1.0);

        float peak = max(max(max(sA.x, sA.y), max(sA.z, sB.x)), max(sB.y, sB.z));
        float trough = min(min(min(sA.x, sA.y), min(sA.z, sB.x)), min(sB.y, sB.z));
        float bestIdx = 0.0;
        if (peak >= 0.04) {
          // Hybrid shape + density matching:
          // - High internal contrast -> 6D staggered-circle contours (/ \ | - ( ) _ ^)
          // - Smooth low-contrast regions -> measured-density ramp (no I/$/@ banding)
          if (peak - trough >= 0.14) {
            float sMean = (sA.x + sA.y + sA.z + sB.x + sB.y + sB.z) / 6.0;
            vec3 eA = pow(max(sA / peak, vec3(0.00001)), vec3(1.45)) * peak;
            vec3 eB = pow(max(sB / peak, vec3(0.00001)), vec3(1.45)) * peak;
            float bestDist = 999.0;
            for (int i = 0; i < ${MAX_GLYPHS}; i++) {
              if (float(i) >= uGlyphCount) break;
              float u = (float(i) + 0.5) / float(${MAX_GLYPHS});
              vec3 gA = texture2D(uShapeData, vec2(u, 0.25)).rgb;
              vec3 gB = texture2D(uShapeData, vec2(u, 0.75)).rgb;
              float gMean = (gA.x + gA.y + gA.z + gB.x + gB.y + gB.z) / 6.0;
              vec3 dA = eA - gA;
              vec3 dB = eB - gB;
              float meanDiff = sMean - gMean;
              float dist = dot(dA, dA) + dot(dB, dB) + meanDiff * meanDiff * 0.8;
              if (dist < bestDist) {
                bestDist = dist;
                bestIdx = float(i);
              }
            }
          } else {
            float dLum = clamp(effectiveLum + dither * (1.25 / max(6.0, uGlyphCount)), 0.0, 0.9999);
            float rank = floor(dLum * uGlyphCount);
            float rU = (rank + 0.5) / float(${MAX_GLYPHS});
            bestIdx = floor(texture2D(uShapeData, vec2(rU, 0.75)).a * 255.0 + 0.5);
          }
        }
        code = bestIdx;
      } else if (uMode == 5) {
        kind = 1.0;
        float colHash = hash12(vec2(cellIdx.x, 7.13));
        float speed = 0.32 + colHash * 0.62;
        float rainHead = fract(uTime * speed * 0.26 + colHash);
        float cellYNorm = 1.0 - cellCenter.y;
        float trailDist = fract(rainHead - cellYNorm);
        // Ascending bounds: 1.0 at head, 0.0 behind trail.
        float rainWave = 1.0 - smoothstep(0.0, 0.28, trailDist);
        float tick = floor(uTime * (2.6 + colHash * 5.2));
        float gRand = hash12(cellIdx + tick * 0.37);
        float gMax = max(1.0, uGlyphCount - 1.0);
        float gIdx = min(uGlyphCount - 1.0, 1.0 + floor(gRand * gMax));
        // Subdued background rain keeps 3D silhouettes crisp; gate subject by alpha so Invert never fills empty space.
        float rainBg = rainWave * 0.14;
        float alphaMask = smoothstep(0.02, 0.2, cellAlpha);
        float subj = (effectiveLum * 1.15 + edgeHit * 0.42) * alphaMask;
        float vis = clamp(max(subj, rainBg), 0.0, 1.0);
        code = vis < 0.055 ? 0.0 : gIdx;
        float isHead = 1.0 - smoothstep(0.0, 0.032, trailDist);
        if (uLightBg == 0) {
          fgCol = mix(fgCol * (0.28 + vis * 1.0), vec3(0.9, 1.0, 0.94), isHead * 0.68 * step(0.12, vis));
        } else {
          vec3 inkCol = uUseSourceColor == 1 ? fgCol : rampColor(clamp(0.48 + vis * 0.52, 0.0, 1.0));
          vec3 inkFade = mix(uBg, inkCol, clamp(0.30 + vis * 0.70, 0.0, 1.0));
          fgCol = mix(inkFade, vec3(0.04, 0.04, 0.06), isHead * 0.5 * step(0.12, vis));
        }
      } else {
        kind = 1.0;
        float dLum = clamp(effectiveLum + dither * (1.25 / max(6.0, uGlyphCount)), 0.0, 0.9999);
        float rank = floor(dLum * uGlyphCount);
        float rU = (rank + 0.5) / float(${MAX_GLYPHS});
        code = floor(texture2D(uShapeData, vec2(rU, 0.75)).a * 255.0 + 0.5);
      }

      if (uBgTint > 0.001 && !(uLightBg == 1 && uMode == 5 && code == 0.0)) {
        bgCol = mix(uBg, fgCol, uBgTint * (0.1 + effectiveLum * 0.45));
        bgActive = 1.0;
      }

      if (uLightBg == 1 && uMode != 5 && effectiveLum < 0.04 && edgeHit < 0.5) {
        kind = 0.0;
        code = 0.0;
        bgActive = 0.0;
      }

      if (uLightBg == 0 && (uMode == 0 || uMode == 1)) {
        float b = uUseSourceColor == 1
          ? (0.8 + effectiveLum * 0.3 + edgeMag * uEdgeStrength * 0.25)
          : (0.48 + effectiveLum * 0.72 + edgeMag * uEdgeStrength * 0.45);
        fgCol = clamp(fgCol * max(0.32, b * fgBoost), 0.0, 1.0);
      }
    }

    if (uOutPass == 0) {
      gl_FragColor = vec4(code / 255.0, centerLum, 0.0, kind / 4.0);
    } else if (uOutPass == 1) {
      gl_FragColor = vec4(clamp(fgCol, 0.0, 1.0), 1.0);
    } else {
      gl_FragColor = vec4(clamp(bgCol, 0.0, 1.0), bgActive);
    }
  }
`;

// Pass 2: Full-resolution crisp composite from authoritative cell-grid textures.
const COMPOSITE_FRAG = `
  precision highp float;

  varying vec2 vUv;

  uniform sampler2D uSource;
  uniform sampler2D uCellMeta;
  uniform sampler2D uCellFg;
  uniform sampler2D uCellBg;
  uniform sampler2D uAtlas;
  uniform sampler2D uEdgeAtlas;

  uniform vec2 uResolution;
  uniform vec2 uCellGrid;
  uniform vec2 uCellPx;
  uniform vec4 uMediaRect;
  uniform vec2 uAtlasGrid;
  uniform vec2 uAtlasStride;
  uniform vec2 uAtlasInner;
  uniform float uTime;

  uniform int uFlipX;
  uniform int uIsLinearSource;
  uniform int uLightBg;
  uniform int uHasCellBg;
  uniform vec3 uBg;
  uniform vec3 uSmokeTint;
  uniform float uSmokeAura;
  uniform float uGlow;
  uniform float uScanlines;
  uniform float uSplit;

  ${GLSL_COLOR_HELPERS}

  /* 2D Simplex Noise from ashima/webgl-noise (MIT). See THIRD_PARTY_NOTICES.txt. */
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

  float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
    vec2 i = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
    m = m * m;
    m = m * m;
    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    vec3 g;
    g.x = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
  }

  float smokeField(vec2 uv) {
    if (uSmokeAura <= 0.001) return 0.0;
    float t = uTime * 0.14;
    vec2 p = uv * 2.6 - vec2(t * 0.55, t * 0.3);
    float w1 = snoise(p + vec2(t * 0.25, -t * 0.15)) * 0.5 + snoise(p * 2.1 + 1.7) * 0.25;
    float n = (snoise(p + vec2(w1 * 0.85, w1 * 0.5)) * 0.6 + snoise(p * 2.0 - vec2(w1 * 0.6)) * 0.3) * 0.5 + 0.5;
    float c = smoothstep(0.3, 0.82, n);
    return pow(max(c, 0.00001), 1.9) * uSmokeAura;
  }

  float sampleAtlasPadded(float idx, vec2 localUv) {
    float col = mod(idx, uAtlasGrid.x);
    float row = floor(idx / uAtlasGrid.x);
    vec2 pad = (uAtlasStride - uAtlasInner) * 0.5;
    vec2 pxInAtlas = vec2(col, uAtlasGrid.y - 1.0 - row) * uAtlasStride + pad + clamp(localUv, 0.0, 1.0) * uAtlasInner;
    return texture2D(uAtlas, pxInAtlas / (uAtlasGrid * uAtlasStride)).r;
  }

  float sampleEdgeGlyph(float idx, vec2 localUv) {
    vec2 pad = (uAtlasStride - uAtlasInner) * 0.5;
    vec2 px = vec2(idx, 0.0) * uAtlasStride + pad + clamp(localUv, 0.0, 1.0) * uAtlasInner;
    return texture2D(uEdgeAtlas, px / (vec2(${EDGE_CHARS.length}.0, 1.0) * uAtlasStride)).r;
  }

  float bitOn(float mask, float bitVal) {
    return mod(floor(mask / bitVal), 2.0);
  }

  void main() {
    vec2 px = vUv * uResolution;

    // Live full-resolution split comparison divider
    if (uSplit > 0.005) {
      if (abs(vUv.x - uSplit) < 1.5 / uResolution.x) {
        gl_FragColor = uLightBg == 1 ? vec4(0.08, 0.07, 0.09, 1.0) : vec4(1.0, 1.0, 1.0, 1.0);
        return;
      }
      if (vUv.x < uSplit) {
        bool inside = vUv.x >= uMediaRect.x && vUv.x <= uMediaRect.x + uMediaRect.z &&
                      vUv.y >= uMediaRect.y && vUv.y <= uMediaRect.y + uMediaRect.w;
        if (!inside) {
          gl_FragColor = vec4(uBg, 1.0);
          return;
        }
        vec2 mUv = (vUv - uMediaRect.xy) / max(uMediaRect.zw, vec2(0.0001));
        if (uFlipX == 1) mUv.x = 1.0 - mUv.x;
        vec4 rawTex = texture2D(uSource, clamp(mUv, 0.0, 1.0));
        vec3 raw = rawTex.rgb;
        if (uIsLinearSource == 1) {
          vec3 straight = rawTex.a > 0.001 ? raw / rawTex.a : vec3(0.0);
          raw = mix(uBg, linearToSrgb(acesToneMap(straight)), rawTex.a);
        } else {
          raw = mix(uBg, raw, rawTex.a);
        }
        gl_FragColor = vec4(raw, 1.0);
        return;
      }
    }

    vec2 cellIdx = floor(vUv * uCellGrid);
    vec2 cellUv = (cellIdx + 0.5) / uCellGrid;
    vec2 localUv = fract(vUv * uCellGrid);

    vec4 meta = texture2D(uCellMeta, cellUv);
    vec4 fgTex = texture2D(uCellFg, cellUv);
    vec4 bgTex = texture2D(uCellBg, cellUv);

    float code = floor(meta.r * 255.0 + 0.5);
    float centerLum = meta.g;
    float kind = floor(meta.a * 4.0 + 0.5);

    float smoke = smokeField(vUv);
    vec3 baseBg = uLightBg == 0
      ? uBg + uSmokeTint * smoke * 0.24
      : mix(uBg, uSmokeTint, smoke * 0.08);
    vec3 outCol = (uHasCellBg == 1 && bgTex.a > 0.01) ? bgTex.rgb : baseBg;
    vec3 fgCol = fgTex.rgb;

    if (kind == 1.0) {
      float m = sampleAtlasPadded(code, localUv);
      outCol = mix(outCol, fgCol, m);
      if (uGlow > 0.001 && uLightBg == 0) {
        outCol += fgCol * m * (0.25 + centerLum * 0.65) * uGlow * 0.34;
      }
    } else if (kind == 2.0) {
      float m = sampleEdgeGlyph(code, localUv);
      outCol = mix(outCol, fgCol, m);
      if (uGlow > 0.001 && uLightBg == 0) {
        outCol += fgCol * m * uGlow * 0.42;
      }
    } else if (kind == 3.0) {
      // Aspect-corrected circular 2x4 Braille dots
      vec2 subGrid = vec2(2.0, 4.0);
      vec2 subIdx = floor(localUv * subGrid);
      vec2 subLocal = fract(localUv * subGrid);
      int rowTop = int(3.0 - subIdx.y);
      int colX = int(subIdx.x);
      float bitVal = 1.0;
      if (colX == 0 && rowTop == 0) bitVal = 1.0;
      else if (colX == 0 && rowTop == 1) bitVal = 2.0;
      else if (colX == 0 && rowTop == 2) bitVal = 4.0;
      else if (colX == 1 && rowTop == 0) bitVal = 8.0;
      else if (colX == 1 && rowTop == 1) bitVal = 16.0;
      else if (colX == 1 && rowTop == 2) bitVal = 32.0;
      else if (colX == 0 && rowTop == 3) bitVal = 64.0;
      else bitVal = 128.0;
      float on = bitOn(code, bitVal);
      float subAspect = (uCellPx.x / 2.0) / max(uCellPx.y / 4.0, 0.001);
      vec2 d = (subLocal - 0.5) * vec2(subAspect, 1.0);
      float dist = length(d);
      // Ascending bounds: 1.0 inside dot, 0.0 outside.
      float dotMask = 1.0 - smoothstep(0.24, 0.4, dist);
      outCol = mix(outCol, fgCol, dotMask * on);
      if (uGlow > 0.001 && uLightBg == 0) {
        float halo = (1.0 - smoothstep(0.18, 0.62, dist)) * on;
        outCol += fgCol * halo * uGlow * 0.24;
      }
    } else if (kind == 4.0) {
      // Seamless crisp 2x2 Chafa quadrant block
      float isRight = step(0.5, localUv.x);
      float isTop = step(0.5, localUv.y);
      float bitVal = 1.0;
      if (isTop > 0.5 && isRight < 0.5) bitVal = 1.0;
      else if (isTop > 0.5 && isRight > 0.5) bitVal = 2.0;
      else if (isTop < 0.5 && isRight < 0.5) bitVal = 4.0;
      else bitVal = 8.0;
      float on = bitOn(code, bitVal);
      outCol = mix(outCol, fgCol, on);
    }

    if (uScanlines > 0.001) {
      float scan = 0.5 + 0.5 * sin(px.y * 1.5707963);
      outCol *= 1.0 - uScanlines * 0.24 * scan;
    }

    gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), 1.0);
  }
`;

export interface EngineCallbacks {
  onMeta?: (meta: GridMeta) => void;
  onError?: (msg: string, sticky?: boolean) => void;
  onContextRestored?: () => void;
}

export class AsciiStudioEngine {
  private readonly host: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene3d: Scene3DController;
  readonly media = new MediaSourceController();

  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly cellScene = new THREE.Scene();
  private readonly compScene = new THREE.Scene();
  private readonly orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly cellMat: THREE.ShaderMaterial;
  private readonly compMat: THREE.ShaderMaterial;

  private srcRT: THREE.WebGLRenderTarget;
  private cellMetaRT: THREE.WebGLRenderTarget;
  private cellFgRT: THREE.WebGLRenderTarget;
  private cellBgRT: THREE.WebGLRenderTarget;
  private cellCols = 1;
  private cellRows = 1;

  private mediaTex: THREE.Texture | null = null;
  private mediaWidth = 1;
  private mediaHeight = 1;
  private mediaMirrorDefault = false;
  private lastVideoTime = -1;
  private watchedVideo: HTMLVideoElement | null = null;

  private atlasTex: THREE.CanvasTexture;
  private edgeAtlasTex: THREE.CanvasTexture;
  private shapeDataTex: THREE.DataTexture;
  private activeCharList: string[] = [];
  private activeCharsetKey = "";

  private activeSource: SourceKind = "model3d";
  private activeSourceLabel = "head.glb";
  private activeWebcamId = 0;
  private pendingImportToken: number | null = null;
  private sourceToken = 0;
  private settings: AsciiSettings;
  private uiVisible = true;
  private mouse = { x: 0, y: 0 };
  private contextLost = false;
  private viewportW = 0;
  private viewportH = 0;
  private viewportDpr = 1;

  private rafId = 0;
  private lastTs = 0;
  private elapsed = 0;
  private fpsFrames = 0;
  private fpsWindowStart = 0;
  private currentFps = 60;
  private frameDirty = true;
  private cellsDirty = true;
  private recordingActive = false;
  private pendingResize = false;
  private prevCamPos = new THREE.Vector3();
  private prevCamQuat = new THREE.Quaternion();
  private callbacks: EngineCallbacks;
  private disposed = false;

  constructor(host: HTMLElement, initialSettings: AsciiSettings, callbacks: EngineCallbacks = {}) {
    this.host = host;
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;

    const w = Math.max(2, host.clientWidth || window.innerWidth);
    const h = Math.max(2, host.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.viewportW = w;
    this.viewportH = h;
    this.viewportDpr = dpr;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    host.appendChild(this.renderer.domElement);

    this.renderer.domElement.addEventListener("webglcontextlost", this.handleContextLost);
    this.renderer.domElement.addEventListener("webglcontextrestored", this.handleContextRestored);

    this.scene3d = new Scene3DController(this.renderer.domElement, w / h);

    // Use HalfFloatType when supported so highlights > 1.0 survive into ACES tone mapping.
    const canHalfFloat =
      this.renderer.capabilities.isWebGL2 &&
      Boolean(
        this.renderer.extensions.get("EXT_color_buffer_float") ||
          this.renderer.extensions.get("EXT_color_buffer_half_float")
      );
    this.srcRT = new THREE.WebGLRenderTarget(
      Math.max(64, Math.floor(w * 0.75)),
      Math.max(64, Math.floor(h * 0.75)),
      {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      }
    );

    const cellRTParams: THREE.RenderTargetOptions = {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.cellMetaRT = new THREE.WebGLRenderTarget(64, 32, cellRTParams);
    this.cellFgRT = new THREE.WebGLRenderTarget(64, 32, cellRTParams);
    this.cellBgRT = new THREE.WebGLRenderTarget(64, 32, cellRTParams);

    this.edgeAtlasTex = this.buildEdgeAtlas();
    this.atlasTex = new THREE.CanvasTexture(document.createElement("canvas"));
    this.shapeDataTex = new THREE.DataTexture(
      new Uint8Array(MAX_GLYPHS * 2 * 4),
      MAX_GLYPHS,
      2,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.shapeDataTex.minFilter = THREE.NearestFilter;
    this.shapeDataTex.magFilter = THREE.NearestFilter;
    this.shapeDataTex.needsUpdate = true;

    this.cellMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: CELL_FRAG,
      uniforms: {
        uSource: { value: this.srcRT.texture },
        uShapeData: { value: this.shapeDataTex },
        uCellGrid: { value: new THREE.Vector2(64, 32) },
        uMediaRect: { value: new THREE.Vector4(0, 0, 1, 1) },
        uGlyphCount: { value: 10 },
        uTime: { value: 0 },
        uMode: { value: MODE_INDEX[initialSettings.mode] },
        uDither: { value: DITHER_INDEX[initialSettings.dither] },
        uUseSourceColor: { value: 1 },
        uInvert: { value: 0 },
        uFlipX: { value: 0 },
        uIsLinearSource: { value: 1 },
        uLightBg: { value: 0 },
        uOutPass: { value: 0 },
        uStopCount: { value: 3 },
        uBg: { value: new THREE.Vector3(0.03, 0.03, 0.05) },
        uStop0: { value: new THREE.Vector3(0.1, 0.1, 0.2) },
        uStop1: { value: new THREE.Vector3(0.4, 0.5, 0.9) },
        uStop2: { value: new THREE.Vector3(0.7, 0.8, 1.0) },
        uStop3: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
        uBrightness: { value: initialSettings.brightness },
        uContrast: { value: initialSettings.contrast },
        uGamma: { value: initialSettings.gamma },
        uSaturation: { value: initialSettings.saturation },
        uEdgeStrength: { value: initialSettings.edgeStrength },
        uEdgeThreshold: { value: initialSettings.edgeThreshold },
        uDogSigma: { value: initialSettings.dogSigma },
        uBgTint: { value: initialSettings.bgTint },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.compMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        uSource: { value: this.srcRT.texture },
        uCellMeta: { value: this.cellMetaRT.texture },
        uCellFg: { value: this.cellFgRT.texture },
        uCellBg: { value: this.cellBgRT.texture },
        uAtlas: { value: this.atlasTex },
        uEdgeAtlas: { value: this.edgeAtlasTex },
        uResolution: { value: new THREE.Vector2(w, h) },
        uCellGrid: { value: new THREE.Vector2(64, 32) },
        uCellPx: { value: new THREE.Vector2(6.6, 11.2) },
        uMediaRect: { value: new THREE.Vector4(0, 0, 1, 1) },
        uAtlasGrid: { value: new THREE.Vector2(16, 4) },
        uAtlasStride: { value: new THREE.Vector2(ATLAS_CELL_W + ATLAS_PAD * 2, ATLAS_CELL_H + ATLAS_PAD * 2) },
        uAtlasInner: { value: new THREE.Vector2(ATLAS_CELL_W, ATLAS_CELL_H) },
        uTime: { value: 0 },
        uFlipX: { value: 0 },
        uIsLinearSource: { value: 1 },
        uLightBg: { value: 0 },
        uHasCellBg: { value: 0 },
        uBg: { value: new THREE.Vector3(0.03, 0.03, 0.05) },
        uSmokeTint: { value: new THREE.Vector3(0.3, 0.4, 0.7) },
        uSmokeAura: { value: initialSettings.smokeAura },
        uGlow: { value: initialSettings.glow },
        uScanlines: { value: initialSettings.scanlines },
        uSplit: { value: initialSettings.showSourceSplit },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.cellScene.add(new THREE.Mesh(this.quadGeo, this.cellMat));
    this.compScene.add(new THREE.Mesh(this.quadGeo, this.compMat));

    this.rebuildAtlas(false);
    this.resizeCellTargets();
    this.syncUniforms();

    // Rebuild font atlases once webfont finishes loading so 6D and Edge glyphs match JetBrains Mono cleanly.
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (this.disposed) return;
        this.edgeAtlasTex.dispose();
        this.edgeAtlasTex = this.buildEdgeAtlas();
        this.compMat.uniforms.uEdgeAtlas.value = this.edgeAtlasTex;
        this.rebuildAtlas(true);
      });
    }

    const tok = ++this.sourceToken;
    this.scene3d
      .loadBuiltin(initialSettings.modelId)
      .then((label) => {
        if (this.disposed || this.activeSource !== "model3d" || !this.scene3d.hasActiveObject()) return;
        this.frameDirty = true;
        this.cellsDirty = true;
        if (tok !== this.sourceToken) return;
        this.activeSourceLabel = label;
        this.emitMeta();
      })
      .catch((err) => {
        if (this.disposed || tok !== this.sourceToken || (err instanceof DOMException && err.name === "AbortError")) return;
        this.callbacks.onError?.(err instanceof Error ? err.message : "Failed to load 3D head model.");
      });

    window.addEventListener("resize", this.handleResize);
    window.addEventListener("pointermove", this.handlePointerMove);

    this.lastTs = performance.now();
    this.fpsWindowStart = this.lastTs;
    this.prevCamPos.copy(this.scene3d.camera.position);
    this.prevCamQuat.copy(this.scene3d.camera.quaternion);
    this.rafId = requestAnimationFrame(this.tick);
  }

  getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  getCanvasContentRect(): Pick<DOMRect, "left" | "top" | "width" | "height"> {
    const host = this.host.getBoundingClientRect();
    if (!this.recordingActive) return host;
    const canvas = this.getCanvas();
    const scale = Math.min(host.width / canvas.width, host.height / canvas.height);
    const width = canvas.width * scale;
    const height = canvas.height * scale;
    return {
      left: host.left + (host.width - width) / 2,
      top: host.top + (host.height - height) / 2,
      width,
      height,
    };
  }

  hasActiveSource(): boolean {
    return this.activeSource === "model3d" ? this.scene3d.hasActiveObject() : this.media.getActive() !== null;
  }

  setUiVisible(visible: boolean): void {
    this.uiVisible = visible;
  }

  private renderFrameImmediate(): void {
    if (this.disposed || this.contextLost) return;
    if (this.activeSource === "model3d") {
      this.renderSource3D();
    } else {
      this.refreshVideoTextureIfNeeded();
    }
    this.renderCellPasses();
    this.renderer.render(this.compScene, this.orthoCam);
    this.frameDirty = false;
    this.cellsDirty = false;
  }

  setRecordingActive(active: boolean): void {
    this.recordingActive = active;
    if (active) {
      this.renderFrameImmediate();
    } else if (this.pendingResize && !this.disposed) {
      this.pendingResize = false;
      this.handleResize();
    }
  }

  flushFrame(): void {
    if (!this.disposed && !this.contextLost) {
      this.renderFrameImmediate();
    }
  }

  private createManagedVideoTexture(vid: HTMLVideoElement): THREE.VideoTexture {
    let activeHandle: number | null = null;
    let texDisposed = false;
    const rawVid = vid as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: VideoFrameRequestCallback) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };
    const hasOwnRvfc = Object.prototype.hasOwnProperty.call(rawVid, "requestVideoFrameCallback");
    const origProp = rawVid.requestVideoFrameCallback;
    const origRvfc = typeof origProp === "function" ? origProp.bind(rawVid) : null;
    if (origRvfc) {
      rawVid.requestVideoFrameCallback = (cb: VideoFrameRequestCallback) => {
        if (texDisposed) return 0;
        const id = origRvfc((now, meta) => {
          activeHandle = null;
          if (!texDisposed) cb(now, meta);
        });
        activeHandle = id;
        return id;
      };
    }
    const tex = new THREE.VideoTexture(vid);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.NoColorSpace;
    const origDispose = tex.dispose.bind(tex);
    tex.dispose = () => {
      texDisposed = true;
      if (activeHandle !== null && typeof rawVid.cancelVideoFrameCallback === "function") {
        rawVid.cancelVideoFrameCallback(activeHandle);
        activeHandle = null;
      }
      if (origRvfc) {
        if (hasOwnRvfc) rawVid.requestVideoFrameCallback = origProp;
        else delete (rawVid as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback;
      }
      origDispose();
    };
    return tex;
  }

  private buildEdgeAtlas(): THREE.CanvasTexture {
    const { canvas } = buildGlyphAtlasAndLookup(
      EDGE_CHARS.join(""),
      ATLAS_CELL_W,
      ATLAS_CELL_H,
      ATLAS_PAD,
      undefined,
      false
    );
    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  private rebuildAtlas(force: boolean): void {
    const charset = resolveCharset(this.settings.charset, this.settings.customChars);
    if (!force && charset === this.activeCharsetKey) return;
    this.activeCharsetKey = charset;

    const { canvas, charList, densityOrder, cols, rows, strideW, strideH, glyphs } = buildGlyphAtlasAndLookup(charset);
    this.activeCharList = charList;

    this.atlasTex.dispose();
    this.atlasTex = new THREE.CanvasTexture(canvas);
    this.atlasTex.minFilter = THREE.LinearFilter;
    this.atlasTex.magFilter = THREE.LinearFilter;
    this.atlasTex.needsUpdate = true;

    const data = new Uint8Array(MAX_GLYPHS * 2 * 4);
    const count = Math.min(charList.length, MAX_GLYPHS);
    for (let i = 0; i < count; i++) {
      const v = glyphs[i].vec;
      const top = i * 4;
      data[top + 0] = Math.round(Math.max(0, Math.min(1, v[0])) * 255);
      data[top + 1] = Math.round(Math.max(0, Math.min(1, v[1])) * 255);
      data[top + 2] = Math.round(Math.max(0, Math.min(1, v[2])) * 255);
      data[top + 3] = 255;

      const bot = (MAX_GLYPHS + i) * 4;
      data[bot + 0] = Math.round(Math.max(0, Math.min(1, v[3])) * 255);
      data[bot + 1] = Math.round(Math.max(0, Math.min(1, v[4])) * 255);
      data[bot + 2] = Math.round(Math.max(0, Math.min(1, v[5])) * 255);
      // Row 1 alpha stores the measured-density rank -> glyph index LUT for hybrid flat-region shading.
      data[bot + 3] = densityOrder[i] ?? i;
    }

    (this.shapeDataTex.image.data as Uint8Array | Uint8ClampedArray).set(data);
    this.shapeDataTex.needsUpdate = true;

    this.cellMat.uniforms.uGlyphCount.value = count;
    this.compMat.uniforms.uAtlas.value = this.atlasTex;
    this.compMat.uniforms.uAtlasGrid.value.set(cols, rows);
    this.compMat.uniforms.uAtlasStride.value.set(strideW, strideH);
    this.frameDirty = true;
    this.cellsDirty = true;
  }

  private getCellDimsPx(): [number, number] {
    const s = Math.max(6, Math.min(28, this.settings.cellSize));
    if (this.settings.mode === "braille") return [s * 0.78, s * 1.32];
    if (this.settings.mode === "blocks") return [s * 0.72, s * 1.24];
    return [s * 0.66, s * 1.12];
  }

  private resizeCellTargets(): void {
    const [cw, ch] = this.getCellDimsPx();
    const cols = Math.max(16, Math.floor(this.viewportW / cw));
    const rows = Math.max(12, Math.floor(this.viewportH / ch));
    if (cols !== this.cellCols || rows !== this.cellRows) {
      this.cellCols = cols;
      this.cellRows = rows;
      this.cellMetaRT.setSize(cols, rows);
      this.cellFgRT.setSize(cols, rows);
      this.cellBgRT.setSize(cols, rows);
    }
    this.cellMat.uniforms.uCellGrid.value.set(cols, rows);
    this.compMat.uniforms.uCellGrid.value.set(cols, rows);
    this.compMat.uniforms.uCellPx.value.set(cw, ch);
  }

  private computeMediaRect(): [number, number, number, number] {
    if (this.activeSource === "model3d" || this.mediaWidth <= 0 || this.mediaHeight <= 0) {
      return [0, 0, 1, 1];
    }
    const dstAspect = this.viewportW / this.viewportH;
    const srcAspect = this.mediaWidth / this.mediaHeight;
    let rw = 1;
    let rh = 1;
    if (srcAspect > dstAspect) {
      rh = dstAspect / srcAspect;
    } else {
      rw = srcAspect / dstAspect;
    }
    return [(1 - rw) * 0.5, (1 - rh) * 0.5, rw, rh];
  }

  private syncUniforms(): void {
    const cu = this.cellMat.uniforms;
    const fu = this.compMat.uniforms;
    const pal = PALETTES[this.settings.palette];
    const packed = packPaletteStops(pal.stops);
    const rect = this.computeMediaRect();
    const isLinear = this.activeSource === "model3d" ? 1 : 0;
    const flipX = this.settings.flipX !== this.mediaMirrorDefault ? 1 : 0;
    const srcTex = this.activeSource === "model3d" || !this.mediaTex ? this.srcRT.texture : this.mediaTex;

    cu.uSource.value = srcTex;
    cu.uMediaRect.value.set(...rect);
    cu.uMode.value = MODE_INDEX[this.settings.mode];
    cu.uDither.value = DITHER_INDEX[this.settings.dither];
    cu.uUseSourceColor.value = pal.useSourceColor ? 1 : 0;
    cu.uInvert.value = this.settings.invert ? 1 : 0;
    cu.uFlipX.value = flipX;
    cu.uIsLinearSource.value = isLinear;
    cu.uLightBg.value = pal.lightBackground ? 1 : 0;
    cu.uStopCount.value = packed.count;
    cu.uBg.value.set(pal.bg[0] / 255, pal.bg[1] / 255, pal.bg[2] / 255);
    cu.uStop0.value.set(...packed.stops[0]);
    cu.uStop1.value.set(...packed.stops[1]);
    cu.uStop2.value.set(...packed.stops[2]);
    cu.uStop3.value.set(...packed.stops[3]);
    cu.uBrightness.value = this.settings.brightness;
    cu.uContrast.value = this.settings.contrast;
    cu.uGamma.value = this.settings.gamma;
    cu.uSaturation.value = this.settings.saturation;
    cu.uEdgeStrength.value = this.settings.edgeStrength;
    cu.uEdgeThreshold.value = this.settings.edgeThreshold;
    cu.uDogSigma.value = this.settings.dogSigma;
    cu.uBgTint.value = this.settings.bgTint;

    fu.uSource.value = srcTex;
    fu.uMediaRect.value.set(...rect);
    fu.uFlipX.value = flipX;
    fu.uIsLinearSource.value = isLinear;
    fu.uLightBg.value = pal.lightBackground ? 1 : 0;
    fu.uHasCellBg.value = this.settings.bgTint > 0.001 || this.settings.mode === "blocks" ? 1 : 0;
    fu.uBg.value.set(pal.bg[0] / 255, pal.bg[1] / 255, pal.bg[2] / 255);
    fu.uSmokeTint.value.set(pal.smokeTint[0] / 255, pal.smokeTint[1] / 255, pal.smokeTint[2] / 255);
    fu.uSmokeAura.value = this.settings.smokeAura;
    fu.uGlow.value = this.settings.glow;
    fu.uScanlines.value = this.settings.scanlines;
    fu.uSplit.value = this.settings.showSourceSplit;
    this.frameDirty = true;
    this.cellsDirty = true;
  }

  private replaceMediaTexture(nextTex: THREE.Texture | null, width: number, height: number, mirrorDefault: boolean): void {
    if (this.mediaTex) {
      this.mediaTex.dispose();
      this.mediaTex = null;
    }
    this.mediaTex = nextTex;
    this.mediaWidth = width;
    this.mediaHeight = height;
    this.mediaMirrorDefault = mirrorDefault;
    this.lastVideoTime = -1;
  }

  updateSettings(next: AsciiSettings): void {
    const cellChanged = next.cellSize !== this.settings.cellSize || next.mode !== this.settings.mode;
    const pauseChanged = next.paused !== this.settings.paused;
    const prevCols = this.cellCols;
    const prevRows = this.cellRows;
    this.settings = { ...next };
    if (pauseChanged && this.activeSource === "webcam") {
      const vid = this.media.getVideo();
      if (vid) {
        if (next.paused) vid.pause();
        else void vid.play().catch(() => {});
      }
    }
    this.rebuildAtlas(false);
    if (cellChanged) this.resizeCellTargets();
    this.syncUniforms();
    if (this.cellCols !== prevCols || this.cellRows !== prevRows) {
      this.emitMeta();
    }
  }

  async selectBuiltinModel(id: AsciiSettings["modelId"]): Promise<void> {
    const tok = ++this.sourceToken;
    const isCurrent = () => !this.disposed && tok === this.sourceToken;
    this.media.cancelPending();
    let label: string;
    try {
      label = await this.scene3d.loadBuiltin(id, isCurrent);
    } catch (err) {
      if (!isCurrent()) throw new DOMException("Superseded model load", "AbortError");
      throw err;
    }
    if (!isCurrent()) throw new DOMException("Superseded model load", "AbortError");
    this.activeWebcamId++;
    this.watchVideo(null);
    this.media.clear();
    this.replaceMediaTexture(null, 1, 1, false);
    this.activeSource = "model3d";
    this.settings.modelId = id;
    this.activeSourceLabel = label;
    this.syncUniforms();
    this.emitMeta();
  }

  private commitImageTexture(label: string): void {
    const active = this.media.getActive();
    if (!active) throw new Error("Image unavailable.");
    const tex = new THREE.Texture(active.source);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    this.replaceMediaTexture(tex, active.width, active.height, false);
    this.activeSource = "image";
    this.activeSourceLabel = label;
    this.syncUniforms();
    this.emitMeta();
  }

  async loadAnyFile(file: File): Promise<{ kind: SourceKind; label: string }> {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const mime = file.type || "";
    const is3d = ["glb", "gltf", "obj", "stl"].includes(ext);
    const isVideo = mime.startsWith("video/") || ["mp4", "webm", "mov", "ogg"].includes(ext);
    const isImage = mime.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"].includes(ext);

    if (!is3d && !isVideo && !isImage) {
      throw new Error(`Unsupported file "${file.name}". Drop a 3D model (.glb/.gltf/.obj/.stl), image, or video.`);
    }

    const tok = ++this.sourceToken;
    const isCurrent = () => !this.disposed && tok === this.sourceToken;

    this.pendingImportToken = tok;
    let label: string;
    try {
      if (is3d) {
        this.media.cancelPending();
        label = await this.scene3d.loadFile(file, isCurrent);
      } else if (isVideo) {
        label = await this.media.loadVideoFile(file, isCurrent, () => !this.settings.paused);
      } else {
        label = await this.media.loadImageFile(file, undefined, isCurrent);
      }
    } catch (err) {
      if (!isCurrent()) throw new DOMException("Superseded file load", "AbortError");
      this.restoreDefaultModelIfEmpty(tok);
      throw err;
    } finally {
      if (this.pendingImportToken === tok) this.pendingImportToken = null;
    }
    if (!isCurrent()) throw new DOMException("Superseded file load", "AbortError");
    this.activeWebcamId++;

    if (is3d) {
      this.watchVideo(null);
      this.media.clear();
      this.replaceMediaTexture(null, 1, 1, false);
      this.activeSource = "model3d";
      this.activeSourceLabel = label;
      this.syncUniforms();
      this.emitMeta();
      return { kind: "model3d", label };
    }

    this.scene3d.cancelPendingLoad();
    if (isVideo) {
      const active = this.media.getActive();
      if (!active) throw new Error("Video frame unavailable.");
      const vidEl = active.source as HTMLVideoElement;
      const tex = this.createManagedVideoTexture(vidEl);
      this.watchVideo(vidEl);
      this.replaceMediaTexture(tex, active.width, active.height, false);
      this.activeSource = "video";
      this.activeSourceLabel = label;
      this.syncUniforms();
      this.emitMeta();
      return { kind: "video", label };
    }

    this.watchVideo(null);
    this.commitImageTexture(label);
    return { kind: "image", label };
  }

  async loadImageBlob(blob: Blob, label = "clipboard.png"): Promise<string> {
    const tok = ++this.sourceToken;
    const isCurrent = () => !this.disposed && tok === this.sourceToken;
    this.pendingImportToken = tok;
    let name: string;
    try {
      name = await this.media.loadImageFile(blob, label, isCurrent);
    } catch (err) {
      if (!isCurrent()) throw new DOMException("Superseded paste load", "AbortError");
      this.restoreDefaultModelIfEmpty(tok);
      throw err;
    } finally {
      if (this.pendingImportToken === tok) this.pendingImportToken = null;
    }
    if (!isCurrent()) throw new DOMException("Superseded paste load", "AbortError");
    this.scene3d.cancelPendingLoad();
    this.activeWebcamId++;
    this.watchVideo(null);
    this.commitImageTexture(name);
    return name;
  }

  async startWebcam(onEnded?: () => void): Promise<string> {
    const tok = ++this.sourceToken;
    const isCurrent = () => !this.disposed && tok === this.sourceToken;
    const camId = ++this.activeWebcamId;
    let label: string;
    try {
      label = await this.media.startWebcam(isCurrent, onEnded ? () => {
        if (!this.disposed && this.activeSource === "webcam" && this.activeWebcamId === camId) {
          onEnded();
        }
      } : undefined);
    } catch (err) {
      this.restoreDefaultModelIfEmpty(tok);
      throw err;
    }
    if (!isCurrent()) {
      this.media.releaseIfWebcam();
      throw new DOMException("Superseded webcam request", "AbortError");
    }
    this.scene3d.cancelPendingLoad();
    const active = this.media.getActive();
    if (!active) {
      this.media.releaseIfWebcam();
      this.restoreDefaultModelIfEmpty(tok);
      throw new Error("Webcam video stream unavailable.");
    }
    const vidEl = active.source as HTMLVideoElement;
    const tex = this.createManagedVideoTexture(vidEl);
    if (this.settings.paused) {
      vidEl.pause();
      tex.needsUpdate = true;
    }
    this.watchVideo(vidEl);
    this.replaceMediaTexture(tex, active.width, active.height, true);
    this.activeSource = "webcam";
    this.activeSourceLabel = label;
    this.syncUniforms();
    this.emitMeta();
    return label;
  }

  nudgeCamera(dAzimuth: number, dPolar: number, dZoomFactor: number): void {
    if (this.activeSource === "model3d") {
      this.scene3d.nudgeCamera(dAzimuth, dPolar, dZoomFactor);
      this.frameDirty = true;
    }
  }

  private restoreDefaultModelIfEmpty(tok: number): void {
    if (
      this.disposed ||
      tok !== this.sourceToken ||
      this.activeSource !== "model3d" ||
      this.scene3d.hasActiveObject()
    ) {
      return;
    }
    const isCurrent = () => !this.disposed && tok === this.sourceToken && this.activeSource === "model3d";
    this.activeSourceLabel = this.settings.modelId === "head" ? "head.glb" : this.settings.modelId;
    this.syncUniforms();
    this.emitMeta();
    this.scene3d
      .loadBuiltin(this.settings.modelId, isCurrent)
      .then((label) => {
        if (!isCurrent()) return;
        this.activeSourceLabel = label;
        this.frameDirty = true;
        this.cellsDirty = true;
        this.emitMeta();
      })
      .catch((err) => {
        if (!isCurrent() || (err instanceof DOMException && err.name === "AbortError")) return;
        this.callbacks.onError?.(err instanceof Error ? err.message : "Failed to load 3D model.");
      });
  }

  retireDisconnectedWebcam(): void {
    // Retire the ended camera stream without canceling an unrelated pending import.
    this.activeWebcamId++;
    this.watchVideo(null);
    this.media.releaseIfWebcam();
    this.replaceMediaTexture(null, 1, 1, false);
    this.activeSource = "model3d";
    if (this.scene3d.hasActiveObject()) {
      this.activeSourceLabel = this.scene3d.getActiveLabel();
      this.syncUniforms();
      this.emitMeta();
      return;
    }
    this.activeSourceLabel = this.settings.modelId === "head" ? "head.glb" : this.settings.modelId;
    this.syncUniforms();
    this.emitMeta();
    if (this.pendingImportToken !== this.sourceToken) this.restoreDefaultModelIfEmpty(this.sourceToken);
  }

  stopMediaReturnTo3D(): void {
    const tok = ++this.sourceToken;
    this.activeWebcamId++;
    this.watchVideo(null);
    this.media.clear();
    this.replaceMediaTexture(null, 1, 1, false);
    this.activeSource = "model3d";
    if (this.scene3d.hasActiveObject()) {
      this.activeSourceLabel = this.scene3d.getActiveLabel();
      this.syncUniforms();
      this.emitMeta();
      return;
    }
    this.restoreDefaultModelIfEmpty(tok);
  }

  resetCamera(): void {
    this.scene3d.resetCamera();
    this.frameDirty = true;
  }

  private renderSource3D(): void {
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setRenderTarget(this.srcRT);
    this.renderer.render(this.scene3d.scene, this.scene3d.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(0x000000, 1);
  }

  resize(): void {
    if (!this.disposed) this.handleResize();
  }

  private handleVideoSeeked = (): void => {
    this.lastVideoTime = -1;
    this.frameDirty = true;
  };

  private watchVideo(vid: HTMLVideoElement | null): void {
    if (this.watchedVideo === vid) return;
    if (this.watchedVideo) {
      this.watchedVideo.removeEventListener("seeked", this.handleVideoSeeked);
    }
    this.watchedVideo = vid;
    if (vid) {
      vid.addEventListener("seeked", this.handleVideoSeeked);
    }
  }

  private refreshVideoTextureIfNeeded(): boolean {
    if (this.activeSource !== "video" && this.activeSource !== "webcam") return false;
    if (this.settings.paused && this.activeSource === "webcam") return false;
    const vid = this.media.getVideo();
    if (!vid || !(this.mediaTex instanceof THREE.VideoTexture)) return false;
    if (vid.seeking || vid.readyState < 2) return false;
    if (vid.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = vid.currentTime;
      this.mediaTex.needsUpdate = true;
      return true;
    }
    return false;
  }

  private renderCellPasses(includeBg = this.settings.bgTint > 0.001 || this.settings.mode === "blocks"): void {
    this.cellMat.uniforms.uOutPass.value = 0;
    this.renderer.setRenderTarget(this.cellMetaRT);
    this.renderer.render(this.cellScene, this.orthoCam);

    this.cellMat.uniforms.uOutPass.value = 1;
    this.renderer.setRenderTarget(this.cellFgRT);
    this.renderer.render(this.cellScene, this.orthoCam);

    if (includeBg) {
      this.cellMat.uniforms.uOutPass.value = 2;
      this.renderer.setRenderTarget(this.cellBgRT);
      this.renderer.render(this.cellScene, this.orthoCam);
    }

    this.renderer.setRenderTarget(null);
  }

  /**
   * Read the exact authoritative cols x rows GPU buffers so every structured export
   * (TXT, 24-bit ANSI, SVG, HTML) matches the live screen 1:1 at full grid resolution.
   */
  buildCurrentExportFrame(): AsciiFrame {
    if (this.contextLost) {
      throw new Error("WebGL context is lost — wait for restore before exporting.");
    }
    if (this.activeSource === "model3d") {
      this.renderSource3D();
    } else {
      this.refreshVideoTextureIfNeeded();
    }
    this.renderCellPasses(true);
    const len = this.cellCols * this.cellRows * 4;
    const meta = new Uint8Array(len);
    const fg = new Uint8Array(len);
    const bg = new Uint8Array(len);
    this.renderer.readRenderTargetPixels(this.cellMetaRT, 0, 0, this.cellCols, this.cellRows, meta);
    this.renderer.readRenderTargetPixels(this.cellFgRT, 0, 0, this.cellCols, this.cellRows, fg);
    this.renderer.readRenderTargetPixels(this.cellBgRT, 0, 0, this.cellCols, this.cellRows, bg);
    return frameFromCellBuffers(
      meta,
      fg,
      bg,
      this.cellCols,
      this.cellRows,
      this.activeCharList,
      PALETTES[this.settings.palette].bgHex
    );
  }

  private isBuiltinHead(): boolean {
    return this.activeSource === "model3d" && this.activeSourceLabel === "head.glb" && this.scene3d.isBuiltinHead();
  }

  exportCurrent(format: "txt" | "ansi" | "svg" | "html", credit?: string): string {
    const frame = this.buildCurrentExportFrame();
    if (format === "txt") return exportTxt(frame);
    if (format === "ansi") return exportAnsi(frame);
    const attribution = this.isBuiltinHead() ? credit ?? HEAD_CREDIT : undefined;
    if (format === "svg") {
      const actualCw = this.viewportW / this.cellCols;
      const actualCh = this.viewportH / this.cellRows;
      const scale = 12 / Math.max(1, actualCh);
      return exportSvg(frame, actualCw * scale, actualCh * scale, attribution);
    }
    return exportHtml(frame, undefined, attribution);
  }

  async capturePngBlob(): Promise<Blob> {
    if (this.contextLost) {
      throw new Error("WebGL context is lost — wait for restore before capturing PNG.");
    }
    if (this.frameDirty) this.renderFrameImmediate();
    const head = this.isBuiltinHead();
    const png = await new Promise<Blob>((resolve, reject) => {
      this.renderer.domElement.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("PNG capture failed."));
      }, "image/png");
    });
    if (!head) return png;
    const bytes = embedPngTextChunk(new Uint8Array(await png.arrayBuffer()), "Copyright", HEAD_CREDIT);
    return new Blob([bytes], { type: "image/png" });
  }

  private emitMeta(): void {
    this.callbacks.onMeta?.({
      cols: this.cellCols,
      rows: this.cellRows,
      fps: this.currentFps,
      sourceLabel: this.activeSourceLabel,
    });
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.callbacks.onError?.("WebGL context lost — waiting to restore.", true);
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.lastVideoTime = -1;
    this.edgeAtlasTex.needsUpdate = true;
    if (this.mediaTex) {
      this.mediaTex.needsUpdate = true;
    }
    this.rebuildAtlas(true);
    this.syncUniforms();
    this.handleResize();
    this.renderFrameImmediate();
    this.callbacks.onContextRestored?.();
  };

  private handleResize = (): void => {
    if (this.recordingActive) {
      this.pendingResize = true;
      return;
    }
    if (this.contextLost) return;
    const w = Math.max(2, this.host.clientWidth || window.innerWidth);
    const h = Math.max(2, this.host.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.viewportW && h === this.viewportH && dpr === this.viewportDpr) {
      return;
    }
    this.viewportW = w;
    this.viewportH = h;
    this.viewportDpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.scene3d.setAspect(w / h);
    this.srcRT.setSize(
      Math.max(64, Math.floor(w * 0.75)),
      Math.max(64, Math.floor(h * 0.75))
    );
    this.compMat.uniforms.uResolution.value.set(w, h);
    this.resizeCellTargets();
    this.syncUniforms();
    this.renderFrameImmediate();
    this.emitMeta();
  };

  private handlePointerMove = (e: PointerEvent): void => {
    // Ignore drags inside the floating inspector/topbar so sliders never yank the 3D head.
    if (e.target !== this.renderer.domElement) return;
    const rect = this.host.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = (1 - (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    this.mouse.x = Math.max(-1, Math.min(1, nx));
    this.mouse.y = Math.max(-1, Math.min(1, ny));
  };

  private tick = (ts: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.tick);
    if (this.contextLost) return;

    const delta = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;

    if (!this.settings.paused) {
      this.elapsed += delta;
    }

    let needCells = this.cellsDirty || this.settings.mode === "matrix";
    if (this.activeSource === "model3d") {
      const trackedX = this.settings.flipX ? -this.mouse.x : this.mouse.x;
      this.scene3d.update(delta, trackedX, this.mouse.y, this.settings);
      const camMoved =
        this.scene3d.camera.position.distanceToSquared(this.prevCamPos) > 1e-8 ||
        1 - Math.abs(this.scene3d.camera.quaternion.dot(this.prevCamQuat)) > 1e-8;
      if (this.settings.paused && !this.frameDirty && !camMoved && !this.recordingActive) {
        this.fpsWindowStart = ts;
        this.fpsFrames = 0;
        return;
      }
      this.prevCamPos.copy(this.scene3d.camera.position);
      this.prevCamQuat.copy(this.scene3d.camera.quaternion);
      this.renderSource3D();
      if (!this.settings.paused || camMoved || this.frameDirty) needCells = true;
    } else {
      const videoUpdated = this.refreshVideoTextureIfNeeded();
      if (videoUpdated) needCells = true;
      if (this.settings.paused && !this.frameDirty && !videoUpdated && !this.recordingActive) {
        this.fpsWindowStart = ts;
        this.fpsFrames = 0;
        return;
      }
    }

    this.frameDirty = false;
    this.cellMat.uniforms.uTime.value = this.elapsed;
    this.compMat.uniforms.uTime.value = this.elapsed;

    if (needCells) {
      this.renderCellPasses();
      this.cellsDirty = false;
    }
    this.renderer.render(this.compScene, this.orthoCam);

    this.fpsFrames++;
    const wallElapsed = (ts - this.fpsWindowStart) / 1000;
    if (wallElapsed >= 0.5) {
      this.currentFps = Math.max(1, Math.round(this.fpsFrames / wallElapsed));
      this.fpsFrames = 0;
      this.fpsWindowStart = ts;
      if (this.uiVisible) this.emitMeta();
    }
  };

  dispose(): void {
    this.disposed = true;
    this.sourceToken++;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener("resize", this.handleResize);
    window.removeEventListener("pointermove", this.handlePointerMove);
    this.renderer.domElement.removeEventListener("webglcontextlost", this.handleContextLost);
    this.renderer.domElement.removeEventListener("webglcontextrestored", this.handleContextRestored);
    this.watchVideo(null);
    this.media.clear();
    this.replaceMediaTexture(null, 1, 1, false);
    this.scene3d.dispose();
    this.srcRT.dispose();
    this.cellMetaRT.dispose();
    this.cellFgRT.dispose();
    this.cellBgRT.dispose();
    this.atlasTex.dispose();
    this.edgeAtlasTex.dispose();
    this.shapeDataTex.dispose();
    this.cellMat.dispose();
    this.compMat.dispose();
    this.quadGeo.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.host) {
      this.host.removeChild(this.renderer.domElement);
    }
  }
}
