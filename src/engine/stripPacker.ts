import type { CutLineStyle, PrinterSettings, StripMetrics } from '../types';
import {
  DOTS_PER_MM,
  PAPER_STEP_DOTS_200DPI,
  PRINTER_WIDTH_PX,
} from '../protocol/tiny';
import { type MonoRaster, computeBlackInkRatio } from '../imaging/raster';
import type { RenderedBlock } from './blockRenderer';

export interface PackedStrip {
  raster: MonoRaster;
  metrics: StripMetrics;
  cutLineRows: number[];
}

function makeCutRow(width: number, style: CutLineStyle): Uint8Array {
  const row = new Uint8Array(width);
  if (style === 'none') return row;
  if (style === 'hairline') {
    row.fill(1);
    return row;
  }
  // Dashed scissor line (8 px dash, 8 px gap)
  for (let x = 0; x < width; x++) {
    row[x] = x % 16 < 8 ? 1 : 0;
  }
  return row;
}

/**
 * Compute exact tail paper fed by printer after the last printed dot-row.
 */
export function estimateTailFeedMm(settings: PrinterSettings): number {
  const stepDots = Math.max(0, settings.postFeedSteps) * PAPER_STEP_DOTS_200DPI;
  const fineDots = Math.max(0, settings.postFeedPadding) * 2;
  return (stepDots + fineDots) / DOTS_PER_MM;
}

/**
 * Pack rendered monochrome blocks into a single continuous 384-px thermal strip,
 * inserting minimal inter-item gaps and optional cut lines to eliminate repeated
 * tear-bar waste.
 */
export function packStrip(
  renderedBlocks: RenderedBlock[],
  settings: PrinterSettings,
): PackedStrip {
  const tailFeedMm = estimateTailFeedMm(settings);
  const gapPx = Math.max(0, Math.round(settings.interItemGapMm * DOTS_PER_MM));

  if (renderedBlocks.length === 0) {
    return {
      raster: { width: PRINTER_WIDTH_PX, height: 0, pixels: new Uint8Array(0) },
      metrics: {
        widthPx: PRINTER_WIDTH_PX,
        heightPx: 0,
        contentMm: 0,
        tailFeedMm,
        totalMm: 0,
        baselineSingleMm: 0,
        savedMm: 0,
        savedPercent: 0,
        blackInkRatio: 0,
        itemCount: 0,
        trimmedPx: 0,
      },
      cutLineRows: [],
    };
  }

  let totalHeight = 0;
  let totalTrimmedPx = 0;
  let sumSingleHeightsPx = 0;

  for (let i = 0; i < renderedBlocks.length; i++) {
    const rb = renderedBlocks[i];
    totalHeight += rb.raster.height;
    totalTrimmedPx += rb.trimmedPx;
    sumSingleHeightsPx += rb.raster.height + rb.trimmedPx;
    if (i < renderedBlocks.length - 1) {
      totalHeight += gapPx;
      if (settings.cutLineStyle !== 'none') totalHeight += 1;
    }
  }

  const pixels = new Uint8Array(PRINTER_WIDTH_PX * totalHeight);
  const cutLineRows: number[] = [];
  let cursorY = 0;

  for (let i = 0; i < renderedBlocks.length; i++) {
    const block = renderedBlocks[i].raster;
    pixels.set(block.pixels, cursorY * PRINTER_WIDTH_PX);
    cursorY += block.height;

    if (i < renderedBlocks.length - 1) {
      const halfBefore = Math.floor(gapPx / 2);
      const halfAfter = gapPx - halfBefore;
      cursorY += halfBefore;
      if (settings.cutLineStyle !== 'none') {
        const cutRow = makeCutRow(PRINTER_WIDTH_PX, settings.cutLineStyle);
        pixels.set(cutRow, cursorY * PRINTER_WIDTH_PX);
        cutLineRows.push(cursorY);
        cursorY += 1;
      }
      cursorY += halfAfter;
    }
  }

  const raster: MonoRaster = {
    width: PRINTER_WIDTH_PX,
    height: totalHeight,
    pixels,
  };

  const contentMm = totalHeight / DOTS_PER_MM;
  const totalMm = contentMm + tailFeedMm;

  // Baseline = what typical companion apps waste printing each block separately
  // with untrimmed margins + full tear-bar feed per item.
  const baselineSingleMm =
    sumSingleHeightsPx / DOTS_PER_MM +
    renderedBlocks.length * Math.max(tailFeedMm, settings.singlePrintTearMm);

  const savedMm = Math.max(0, baselineSingleMm - totalMm);
  const savedPercent =
    baselineSingleMm > 0 ? Math.min(95, Math.round((savedMm / baselineSingleMm) * 100)) : 0;

  return {
    raster,
    metrics: {
      widthPx: PRINTER_WIDTH_PX,
      heightPx: totalHeight,
      contentMm,
      tailFeedMm,
      totalMm,
      baselineSingleMm,
      savedMm,
      savedPercent,
      blackInkRatio: computeBlackInkRatio(raster),
      itemCount: renderedBlocks.length,
      trimmedPx: totalTrimmedPx,
    },
    cutLineRows,
  };
}
