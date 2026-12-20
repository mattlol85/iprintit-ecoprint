import { describe, expect, it } from 'vitest';
import { packStrip } from '../src/engine/stripPacker';
import { DEFAULT_SETTINGS } from '../src/engine/storage';
import { PRINTER_WIDTH_PX } from '../src/protocol/tiny';

function makeBlock(height: number, trimmedPx = 0) {
  const pixels = new Uint8Array(PRINTER_WIDTH_PX * height);
  for (let y = 0; y < height; y++) pixels[y * PRINTER_WIDTH_PX] = 1;
  return {
    raster: { width: PRINTER_WIDTH_PX, height, pixels },
    trimmedPx,
  };
}

describe('Strip packer waste-savings math', () => {
  it('saves substantial tear-bar paper when packing multiple short labels', () => {
    const packed = packStrip(
      [makeBlock(60, 12), makeBlock(60, 12), makeBlock(60, 12)],
      DEFAULT_SETTINGS,
    );

    expect(packed.cutLineRows).toHaveLength(2);
    expect(packed.metrics.itemCount).toBe(3);
    expect(packed.metrics.trimmedPx).toBe(36);
    expect(packed.metrics.totalMm).toBeLessThan(packed.metrics.baselineSingleMm);
    expect(packed.metrics.savedPercent).toBeGreaterThan(40);
  });

  it('returns zero metrics cleanly when queue is empty', () => {
    const packed = packStrip([], DEFAULT_SETTINGS);
    expect(packed.metrics.heightPx).toBe(0);
    expect(packed.metrics.totalMm).toBe(0);
    expect(packed.metrics.savedPercent).toBe(0);
  });
});
