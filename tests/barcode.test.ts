import { describe, expect, it } from 'vitest';
import { encodeCode128B } from '../src/imaging/barcode';

describe('Code 128B encoder', () => {
  it('computes correct Start B, data, checksum, and Stop codes', () => {
    const result = encodeCode128B('AB');
    // Start B = 104, 'A' = 33, 'B' = 34
    // Checksum = (104 + 33*1 + 34*2) % 103 = 205 % 103 = 102
    expect(result.codes).toEqual([104, 33, 34, 102, 106]);
    expect(result.checksum).toBe(102);
    // 4 codes * 11 modules + stop 13 modules = 57 modules
    expect(result.modules.length).toBe(57);
  });

  it('sanitizes non-printable characters and falls back cleanly when empty', () => {
    const result = encodeCode128B('\n\t');
    expect(result.codes[0]).toBe(104);
    expect(result.codes[result.codes.length - 1]).toBe(106);
  });
});
