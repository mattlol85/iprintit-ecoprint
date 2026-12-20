import { describe, expect, it } from 'vitest';
import {
  computeBlackInkRatio,
  ditherRgbaToMono,
  trimVerticalWhitespace,
} from '../src/imaging/raster';

describe('Raster and dithering engine', () => {
  it('trims empty top and bottom rows while keeping configurable padding', () => {
    const width = 16;
    const height = 20;
    const pixels = new Uint8Array(width * height);
    pixels[8 * width + 4] = 1;
    pixels[11 * width + 9] = 1;

    const trimmed = trimVerticalWhitespace({ width, height, pixels }, 1);
    expect(trimmed.trimmedTop).toBe(7);
    expect(trimmed.trimmedBottom).toBe(7);
    expect(trimmed.raster.height).toBe(6);
    expect(trimmed.raster.pixels[1 * width + 4]).toBe(1);
    expect(trimmed.raster.pixels[4 * width + 9]).toBe(1);
  });

  it('collapses fully blank rasters to 1px height', () => {
    const trimmed = trimVerticalWhitespace({
      width: 10,
      height: 30,
      pixels: new Uint8Array(300),
    });
    expect(trimmed.raster.height).toBe(1);
    expect(trimmed.trimmedTop).toBe(29);
  });

  it('produces valid 1-bit output across all dithering methods', () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const v = Math.round((x / (w - 1)) * 255);
        rgba[idx] = v;
        rgba[idx + 1] = v;
        rgba[idx + 2] = v;
        rgba[idx + 3] = 255;
      }
    }

    for (const method of ['atkinson', 'floyd', 'bayer', 'threshold'] as const) {
      const mono = ditherRgbaToMono(rgba, w, h, {
        method,
        contrast: 0,
        brightness: 0,
        gamma: 1,
        invert: false,
      });
      const ratio = computeBlackInkRatio(mono);
      expect(ratio).toBeGreaterThan(0.25);
      expect(ratio).toBeLessThan(0.75);
      expect(mono.pixels.every((p) => p === 0 || p === 1)).toBe(true);
    }
  });
});
