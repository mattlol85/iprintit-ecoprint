/**
 * Minimal offline Code 128B barcode encoder (ISO/IEC 15417).
 * Produces an exact binary bar pattern array (1 = black bar, 0 = white space)
 * for crisp pixel-aligned 1-bit thermal printing.
 */

const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_B = 104;
const STOP = 106;

export interface Code128Result {
  modules: Uint8Array;
  checksum: number;
  codes: number[];
}

export function encodeCode128B(text: string): Code128Result {
  const sanitized = text.replace(/[^\x20-\x7e]/g, '');
  const value = sanitized.length > 0 ? sanitized : '0000';

  const codes: number[] = [START_B];
  let weightedSum = START_B;

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i) - 32;
    codes.push(code);
    weightedSum += code * (i + 1);
  }

  const checksum = weightedSum % 103;
  codes.push(checksum);
  codes.push(STOP);

  const bits: number[] = [];
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    for (let i = 0; i < pattern.length; i++) {
      const width = Number(pattern[i]);
      const isBar = i % 2 === 0 ? 1 : 0;
      for (let w = 0; w < width; w++) bits.push(isBar);
    }
  }

  return {
    modules: Uint8Array.from(bits),
    checksum,
    codes,
  };
}

export function drawCode128ToCanvas(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  maxWidth: number,
  height: number,
): { renderedWidth: number; modulePx: number } {
  const encoded = encodeCode128B(value);
  const quietModules = 10;
  const totalModules = encoded.modules.length + quietModules * 2;
  const modulePx = Math.max(1, Math.floor(maxWidth / totalModules));
  const renderedWidth = totalModules * modulePx;
  const startX = Math.round(x + (maxWidth - renderedWidth) / 2);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(startX, y, renderedWidth, height);

  ctx.fillStyle = '#000000';
  const offset = quietModules * modulePx;
  for (let i = 0; i < encoded.modules.length; i++) {
    if (encoded.modules[i] === 1) {
      ctx.fillRect(startX + offset + i * modulePx, y, modulePx, height);
    }
  }

  return { renderedWidth, modulePx };
}
