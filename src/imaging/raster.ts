import type { DitherMethod } from '../types';

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

export interface MonoRaster {
  width: number;
  height: number;
  pixels: Uint8Array; // 0 = white, 1 = black
}

export interface DitherOptions {
  method: DitherMethod;
  contrast: number; // -100..100
  brightness: number; // -100..100
  gamma: number; // 0.4..2.4
  invert: boolean;
}

/**
 * Apply brightness, contrast, and gamma to an RGBA image and dither it to
 * a crisp 1-bit monochrome thermal raster (0 = white, 1 = black).
 */
export function ditherRgbaToMono(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  opts: DitherOptions,
): MonoRaster {
  const gray = new Float32Array(width * height);
  const contrastFactor = (259 * (opts.contrast + 255)) / (255 * (259 - opts.contrast));
  const invGamma = 1 / Math.max(0.2, Math.min(3.0, opts.gamma));

  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    const alpha = rgba[p + 3] / 255;
    // Composite transparent pixels over pure white thermal paper
    const r = rgba[p] * alpha + 255 * (1 - alpha);
    const g = rgba[p + 1] * alpha + 255 * (1 - alpha);
    const b = rgba[p + 2] * alpha + 255 * (1 - alpha);

    let lum = 0.299 * r + 0.587 * g + 0.114 * b;
    lum = contrastFactor * (lum - 128) + 128 + opts.brightness * 1.6;
    lum = Math.max(0, Math.min(255, lum));
    lum = 255 * Math.pow(lum / 255, invGamma);
    if (opts.invert) lum = 255 - lum;
    gray[i] = lum;
  }

  const pixels = new Uint8Array(width * height);

  if (opts.method === 'threshold') {
    for (let i = 0; i < pixels.length; i++) {
      pixels[i] = gray[i] < 132 ? 1 : 0;
    }
    return { width, height, pixels };
  }

  if (opts.method === 'bayer') {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const threshold = ((BAYER_4X4[y & 3][x & 3] + 0.5) / 16) * 255;
        pixels[idx] = gray[idx] < threshold ? 1 : 0;
      }
    }
    return { width, height, pixels };
  }

  if (opts.method === 'atkinson') {
    // Bill Atkinson dithering: sharper highlights, less muddy thermal black!
    const buf = gray.slice();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const old = buf[idx];
        const newVal = old < 128 ? 0 : 255;
        pixels[idx] = newVal === 0 ? 1 : 0;
        const err = (old - newVal) / 8;

        if (x + 1 < width) buf[idx + 1] += err;
        if (x + 2 < width) buf[idx + 2] += err;
        if (y + 1 < height) {
          if (x - 1 >= 0) buf[idx + width - 1] += err;
          buf[idx + width] += err;
          if (x + 1 < width) buf[idx + width + 1] += err;
        }
        if (y + 2 < height) {
          buf[idx + width * 2] += err;
        }
      }
    }
    return { width, height, pixels };
  }

  // Floyd-Steinberg
  const buf = gray.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const old = buf[idx];
      const newVal = old < 128 ? 0 : 255;
      pixels[idx] = newVal === 0 ? 1 : 0;
      const err = old - newVal;

      if (x + 1 < width) buf[idx + 1] += err * (7 / 16);
      if (y + 1 < height) {
        if (x - 1 >= 0) buf[idx + width - 1] += err * (3 / 16);
        buf[idx + width] += err * (5 / 16);
        if (x + 1 < width) buf[idx + width + 1] += err * (1 / 16);
      }
    }
  }
  return { width, height, pixels };
}

/**
 * Convert an already high-contrast canvas (text/labels/QR) to 1-bit monochrome.
 */
export function canvasToMono(canvas: HTMLCanvasElement, threshold = 198): MonoRaster {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { width: canvas.width, height: canvas.height, pixels: new Uint8Array(0) };
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = img.data;
  const pixels = new Uint8Array(canvas.width * canvas.height);

  for (let i = 0; i < pixels.length; i++) {
    const p = i * 4;
    const alpha = data[p + 3] / 255;
    const r = data[p] * alpha + 255 * (1 - alpha);
    const g = data[p + 1] * alpha + 255 * (1 - alpha);
    const b = data[p + 2] * alpha + 255 * (1 - alpha);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    pixels[i] = lum < threshold ? 1 : 0;
  }

  return { width: canvas.width, height: canvas.height, pixels };
}

/**
 * Paint a 1-bit monochrome raster back onto an HTMLCanvasElement (thermal ink color).
 */
export function monoToCanvas(
  raster: MonoRaster,
  inkRgb: [number, number, number] = [24, 24, 27],
  paperRgb: [number, number, number] = [253, 252, 248],
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = raster.width;
  canvas.height = Math.max(1, raster.height);
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(canvas.width, canvas.height);
  const out = img.data;

  for (let i = 0; i < raster.width * raster.height; i++) {
    const p = i * 4;
    const isBlack = raster.pixels[i] === 1;
    out[p] = isBlack ? inkRgb[0] : paperRgb[0];
    out[p + 1] = isBlack ? inkRgb[1] : paperRgb[1];
    out[p + 2] = isBlack ? inkRgb[2] : paperRgb[2];
    out[p + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

export interface TrimResult {
  raster: MonoRaster;
  trimmedTop: number;
  trimmedBottom: number;
}

/**
 * Trim empty white rows from the top and bottom of a monochrome raster,
 * leaving a tight optional pad (in pixels) so paper is never wasted.
 */
export function trimVerticalWhitespace(raster: MonoRaster, padPx = 2): TrimResult {
  const { width, height, pixels } = raster;
  if (height === 0 || width === 0) {
    return { raster, trimmedTop: 0, trimmedBottom: 0 };
  }

  let firstRow = -1;
  let lastRow = -1;

  for (let y = 0; y < height; y++) {
    const offset = y * width;
    for (let x = 0; x < width; x++) {
      if (pixels[offset + x] === 1) {
        firstRow = y;
        break;
      }
    }
    if (firstRow !== -1) break;
  }

  if (firstRow === -1) {
    // Entirely blank block — collapse to minimal 1px strip
    return {
      raster: { width, height: 1, pixels: new Uint8Array(width) },
      trimmedTop: Math.max(0, height - 1),
      trimmedBottom: 0,
    };
  }

  for (let y = height - 1; y >= firstRow; y--) {
    const offset = y * width;
    for (let x = 0; x < width; x++) {
      if (pixels[offset + x] === 1) {
        lastRow = y;
        break;
      }
    }
    if (lastRow !== -1) break;
  }

  const startY = Math.max(0, firstRow - padPx);
  const endY = Math.min(height - 1, lastRow + padPx);
  const newHeight = endY - startY + 1;

  if (startY === 0 && endY === height - 1) {
    return { raster, trimmedTop: 0, trimmedBottom: 0 };
  }

  const sliced = pixels.slice(startY * width, (endY + 1) * width);
  return {
    raster: { width, height: newHeight, pixels: sliced },
    trimmedTop: startY,
    trimmedBottom: height - 1 - endY,
  };
}

export function computeBlackInkRatio(raster: MonoRaster): number {
  if (raster.pixels.length === 0) return 0;
  let black = 0;
  for (let i = 0; i < raster.pixels.length; i++) {
    black += raster.pixels[i];
  }
  return black / raster.pixels.length;
}
