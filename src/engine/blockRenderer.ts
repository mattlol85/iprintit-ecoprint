import type {
  BarcodeBlock,
  ChecklistBlock,
  ImageBlock,
  LabelBlock,
  NoteBlock,
  PrintBlock,
  QrBlock,
} from '../types';
import { PRINTER_WIDTH_PX, DOTS_PER_MM } from '../protocol/tiny';
import {
  type MonoRaster,
  canvasToMono,
  ditherRgbaToMono,
  trimVerticalWhitespace,
} from '../imaging/raster';
import { buildQrPayload, drawQrToCanvas, getQrDefaultCaption } from '../imaging/qr';
import { drawCode128ToCanvas } from '../imaging/barcode';

const FONT_MAP = {
  mono: '"IBM Plex Mono", "Courier New", monospace',
  sans: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
} as const;

const imageCache = new Map<string, HTMLImageElement>();

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(dataUrl);
  if (cached && cached.complete) return Promise.resolve(cached);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      imageCache.set(dataUrl, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = dataUrl;
  });
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const rawLine of paragraphs) {
    if (rawLine.trim() === '') {
      lines.push('');
      continue;
    }
    const words = rawLine.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        // Break oversized single tokens (e.g. URLs) cleanly by character
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [''];
}

function createWhiteCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = Math.max(1, Math.ceil(height));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

function formatShortDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortTimestamp(): string {
  const d = new Date();
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${formatShortDate()} ${h}:${min}`;
}

function renderNoteBlock(block: NoteBlock): HTMLCanvasElement {
  const W = PRINTER_WIDTH_PX;
  const padX = block.border ? 14 : 6;
  const padY = block.border ? 12 : 4;
  const contentW = W - padX * 2;
  const font = FONT_MAP[block.fontFamily];
  const linePx = Math.round(block.fontSize * block.lineHeight);
  const titleFontSize = Math.round(block.fontSize * 1.2);

  const measure = createWhiteCanvas(W, 20).getContext('2d')!;
  measure.font = `500 ${block.fontSize}px ${font}`;
  const bodyLines = wrapText(measure, block.text || ' ', contentW);

  measure.font = `700 ${titleFontSize}px ${FONT_MAP.sans}`;
  const titleLines = block.title.trim() ? wrapText(measure, block.title.trim(), contentW) : [];

  let totalH = padY;
  if (titleLines.length > 0) {
    totalH += titleLines.length * Math.round(titleFontSize * 1.2) + 8;
  }
  totalH += bodyLines.length * linePx;
  if (block.showTimestamp) {
    totalH += 20;
  }
  totalH += padY;

  const canvas = createWhiteCanvas(W, totalH);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  if (block.border) {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, W - 4, Math.ceil(totalH) - 4);
  }

  let y = padY;
  if (titleLines.length > 0) {
    ctx.font = `700 ${titleFontSize}px ${FONT_MAP.sans}`;
    ctx.textAlign = block.align;
    const tx = block.align === 'center' ? W / 2 : padX;
    for (const line of titleLines) {
      ctx.fillText(line, tx, y);
      y += Math.round(titleFontSize * 1.2);
    }
    ctx.fillRect(padX, y + 2, contentW, 2);
    y += 8;
  }

  ctx.font = `500 ${block.fontSize}px ${font}`;
  ctx.textAlign = block.align;
  const x = block.align === 'center' ? W / 2 : padX;
  for (const line of bodyLines) {
    // Support simple markdown-lite bold heading lines prefixed with ** or ##
    if (line.startsWith('## ')) {
      ctx.font = `700 ${block.fontSize}px ${FONT_MAP.sans}`;
      ctx.fillText(line.slice(3), x, y);
      ctx.font = `500 ${block.fontSize}px ${font}`;
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      ctx.fillText(`• ${line.slice(2)}`, x, y);
    } else {
      ctx.fillText(line, x, y);
    }
    y += linePx;
  }

  if (block.showTimestamp) {
    ctx.font = `500 14px ${FONT_MAP.mono}`;
    ctx.textAlign = 'right';
    ctx.fillText(formatShortTimestamp(), W - padX, y + 4);
  }

  return canvas;
}

function renderChecklistBlock(block: ChecklistBlock): HTMLCanvasElement {
  const W = PRINTER_WIDTH_PX;
  const padX = 6;
  const padY = 4;
  const gapCol = 14;
  const colCount = block.columns;
  const colW = colCount === 2 ? Math.floor((W - padX * 2 - gapCol) / 2) : W - padX * 2;
  const boxSize = Math.max(13, Math.round(block.fontSize * 0.78));
  const textOffset = boxSize + 7;
  const lineH = Math.round(block.fontSize * (block.compact ? 1.15 : 1.38));
  const itemGap = block.compact ? 3 : 7;

  const items = block.itemsText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const safeItems = items.length > 0 ? items : ['Add checklist items'];

  const measure = createWhiteCanvas(W, 20).getContext('2d')!;
  measure.font = `500 ${block.fontSize}px ${FONT_MAP.sans}`;

  const wrappedItems = safeItems.map((raw) => {
    const checked = /^\[[xX]\]\s*/.test(raw);
    const label = raw.replace(/^\[[ xX]?\]\s*/, '');
    const lines = wrapText(measure, label, colW - textOffset);
    return { checked, lines, height: Math.max(boxSize + 2, lines.length * lineH) };
  });

  // Pack items into rows for 1 or 2 columns
  const rowHeights: number[] = [];
  for (let i = 0; i < wrappedItems.length; i += colCount) {
    let maxH = wrappedItems[i].height;
    if (colCount === 2 && wrappedItems[i + 1]) {
      maxH = Math.max(maxH, wrappedItems[i + 1].height);
    }
    rowHeights.push(maxH);
  }

  let totalH = padY;
  const hasHeader = Boolean(block.title.trim()) || block.showDate;
  if (hasHeader) totalH += 28;
  totalH += rowHeights.reduce((a, b) => a + b + itemGap, 0);
  totalH += padY;

  const canvas = createWhiteCanvas(W, totalH);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'top';

  let y = padY;
  if (hasHeader) {
    ctx.font = `700 20px ${FONT_MAP.sans}`;
    ctx.textAlign = 'left';
    ctx.fillText(block.title.trim() || 'CHECKLIST', padX, y);
    if (block.showDate) {
      ctx.font = `500 14px ${FONT_MAP.mono}`;
      ctx.textAlign = 'right';
      ctx.fillText(formatShortDate(), W - padX, y + 4);
    }
    y += 23;
    ctx.fillRect(padX, y, W - padX * 2, 2);
    y += 5;
  }

  ctx.font = `500 ${block.fontSize}px ${FONT_MAP.sans}`;
  ctx.textAlign = 'left';
  ctx.lineWidth = 2;

  let rowIdx = 0;
  for (let i = 0; i < wrappedItems.length; i += colCount) {
    for (let c = 0; c < colCount; c++) {
      const item = wrappedItems[i + c];
      if (!item) break;
      const x = padX + c * (colW + gapCol);
      const boxY = y + Math.max(0, Math.round((lineH - boxSize) / 2) - 1);
      ctx.strokeRect(x + 1, boxY, boxSize, boxSize);
      if (item.checked) {
        ctx.beginPath();
        ctx.moveTo(x + 3, boxY + boxSize / 2);
        ctx.lineTo(x + boxSize / 2, boxY + boxSize - 3);
        ctx.lineTo(x + boxSize - 2, boxY + 3);
        ctx.stroke();
      }
      let ly = y;
      for (const line of item.lines) {
        ctx.fillText(line, x + textOffset, ly);
        ly += lineH;
      }
    }
    y += rowHeights[rowIdx] + itemGap;
    rowIdx++;
  }

  return canvas;
}

function drawSingleLabelCell(
  ctx: CanvasRenderingContext2D,
  block: LabelBlock,
  cellX: number,
  cellY: number,
  cellW: number,
  cellH: number,
): void {
  const pad = block.border ? 8 : 4;
  if (block.invert) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(cellX + 1, cellY + 1, cellW - 2, cellH - 2);
  } else if (block.border) {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.strokeRect(cellX + 2, cellY + 2, cellW - 4, cellH - 4);
  }

  const fg = block.invert ? '#FFFFFF' : '#000000';
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const drawContent = (w: number, h: number) => {
    const mainSize = Math.min(block.fontSize, Math.max(14, Math.floor(w / 4)));
    ctx.font = `700 ${mainSize}px ${FONT_MAP.sans}`;
    const mainLines = wrapText(ctx, block.text.trim() || 'LABEL', w - pad * 2);
    const mainLineH = Math.round(mainSize * 1.12);

    const subText = [block.subtext.trim(), block.includeDate ? formatShortDate() : '']
      .filter(Boolean)
      .join(' · ');
    const subSize = Math.max(14, Math.round(mainSize * 0.5));
    ctx.font = `700 ${subSize}px ${FONT_MAP.mono}`;
    const subLines = subText ? wrapText(ctx, subText, w - pad * 2) : [];
    const subLineH = Math.round(subSize * 1.2);

    const contentH =
      mainLines.length * mainLineH + (subLines.length > 0 ? 4 + subLines.length * subLineH : 0);
    let cy = -contentH / 2 + mainLineH / 2;

    ctx.font = `700 ${mainSize}px ${FONT_MAP.sans}`;
    for (const line of mainLines) {
      ctx.fillText(line, 0, cy, w - pad * 2);
      cy += mainLineH;
    }

    if (subLines.length > 0) {
      cy = cy - mainLineH / 2 + 4 + subLineH / 2;
      ctx.font = `700 ${subSize}px ${FONT_MAP.mono}`;
      for (const line of subLines) {
        ctx.fillText(line, 0, cy, w - pad * 2);
        cy += subLineH;
      }
    }
    void h;
  };

  ctx.save();
  ctx.translate(cellX + cellW / 2, cellY + cellH / 2);
  if (block.rotate90) {
    ctx.rotate(-Math.PI / 2);
    drawContent(cellH, cellW);
  } else {
    drawContent(cellW, cellH);
  }
  ctx.restore();
}

function renderLabelBlock(block: LabelBlock): HTMLCanvasElement {
  const W = PRINTER_WIDTH_PX;
  const cols = block.repeatUp;
  const gap = cols > 1 ? 8 : 0;
  const cellW = Math.floor((W - gap * (cols - 1)) / cols);

  let cellH = 68;
  if (block.rotate90) {
    // Tall narrow flag optimized for wrapping around cables
    cellH = Math.max(96, Math.min(200, (block.text.length + 4) * 14));
  } else {
    const tmp = createWhiteCanvas(W, 20).getContext('2d')!;
    const mainSize = Math.min(block.fontSize, Math.max(14, Math.floor(cellW / 4)));
    tmp.font = `700 ${mainSize}px ${FONT_MAP.sans}`;
    const mainLines = wrapText(tmp, block.text.trim() || 'LABEL', cellW - 16);
    const hasSub = Boolean(block.subtext.trim()) || block.includeDate;
    cellH = Math.max(44, mainLines.length * Math.round(mainSize * 1.15) + (hasSub ? 28 : 18));
  }

  const canvas = createWhiteCanvas(W, cellH);
  const ctx = canvas.getContext('2d')!;

  for (let i = 0; i < cols; i++) {
    const cx = i * (cellW + gap);
    drawSingleLabelCell(ctx, block, cx, 0, cellW, cellH);
    if (i < cols - 1) {
      // Subtle vertical scissor tick between repeating labels
      ctx.save();
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      const divX = cx + cellW + Math.round(gap / 2);
      ctx.moveTo(divX, 2);
      ctx.lineTo(divX, cellH - 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  return canvas;
}

function renderQrBlock(block: QrBlock): HTMLCanvasElement {
  const W = PRINTER_WIDTH_PX;
  const payload = buildQrPayload(block);
  const caption = getQrDefaultCaption(block);
  const pad = block.border ? 12 : 6;

  if (block.sideBySide && caption) {
    const qrTarget = Math.min(184, Math.max(112, block.qrSize));
    const textX = pad + qrTarget + 12;
    const textW = Math.max(80, W - textX - pad);

    const measure = createWhiteCanvas(W, 20).getContext('2d')!;
    measure.font = `600 17px ${FONT_MAP.sans}`;
    const capLines = wrapText(measure, caption, textW);
    const capH = capLines.length * 22;

    // Pre-draw QR onto scratch canvas to learn exact snapped pixel size
    const tmpQr = createWhiteCanvas(qrTarget, qrTarget);
    const qrInfo = drawQrToCanvas(tmpQr.getContext('2d')!, payload, 0, 0, qrTarget, 2);
    const h = Math.max(qrInfo.renderedSize, capH) + pad * 2;

    const canvas = createWhiteCanvas(W, h);
    const ctx = canvas.getContext('2d')!;
    if (block.border) {
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, W - 4, h - 4);
    }

    const qrY = Math.round((h - qrInfo.renderedSize) / 2);
    drawQrToCanvas(ctx, payload, pad, qrY, qrTarget, 2);

    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const actualTextX = pad + qrInfo.renderedSize + 12;
    const actualTextW = Math.max(80, W - actualTextX - pad);
    ctx.font = `700 18px ${FONT_MAP.sans}`;
    const finalLines = wrapText(ctx, caption, actualTextW);
    let ty = Math.round((h - finalLines.length * 22) / 2);
    finalLines.forEach((line, idx) => {
      ctx.font = idx === 0 ? `700 19px ${FONT_MAP.sans}` : `600 16px ${FONT_MAP.mono}`;
      ctx.fillText(line, actualTextX, ty, actualTextW);
      ty += 22;
    });

    return canvas;
  }

  // Stacked QR layout (centered)
  const qrTarget = Math.min(W - pad * 2, Math.max(112, block.qrSize));
  const tmpQr = createWhiteCanvas(qrTarget, qrTarget);
  const qrInfo = drawQrToCanvas(tmpQr.getContext('2d')!, payload, 0, 0, qrTarget, 2);

  const measure = createWhiteCanvas(W, 20).getContext('2d')!;
  measure.font = `600 16px ${FONT_MAP.mono}`;
  const capLines = caption ? wrapText(measure, caption, W - pad * 2) : [];
  const totalH = pad + qrInfo.renderedSize + (capLines.length > 0 ? 8 + capLines.length * 21 : 0) + pad;

  const canvas = createWhiteCanvas(W, totalH);
  const ctx = canvas.getContext('2d')!;
  if (block.border) {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, W - 4, totalH - 4);
  }

  const qx = Math.round((W - qrInfo.renderedSize) / 2);
  drawQrToCanvas(ctx, payload, qx, pad, qrTarget, 2);

  if (capLines.length > 0) {
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `600 16px ${FONT_MAP.mono}`;
    let ty = pad + qrInfo.renderedSize + 8;
    for (const line of capLines) {
      ctx.fillText(line, W / 2, ty);
      ty += 21;
    }
  }

  return canvas;
}

function renderBarcodeBlock(block: BarcodeBlock): HTMLCanvasElement {
  const W = PRINTER_WIDTH_PX;
  const cols = block.repeatUp;
  const gap = cols > 1 ? 10 : 0;
  const cellW = Math.floor((W - gap * (cols - 1)) / cols);

  const barH = Math.max(32, Math.min(120, block.height));
  const labelH = block.label.trim() ? 22 : 0;
  const valueH = block.showText ? 20 : 0;
  const totalH = 6 + labelH + barH + valueH + 6;

  const canvas = createWhiteCanvas(W, totalH);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';

  for (let i = 0; i < cols; i++) {
    const cx = i * (cellW + gap);
    let y = 6;
    if (block.label.trim()) {
      ctx.font = `700 16px ${FONT_MAP.sans}`;
      ctx.fillText(block.label.trim(), cx + cellW / 2, y, cellW - 8);
      y += labelH;
    }
    drawCode128ToCanvas(ctx, block.value.trim() || '000000', cx + 2, y, cellW - 4, barH);
    y += barH + 3;
    if (block.showText) {
      ctx.font = `500 14px ${FONT_MAP.mono}`;
      ctx.fillText(block.value.trim() || '000000', cx + cellW / 2, y, cellW - 8);
    }
  }

  return canvas;
}

async function renderImageBlock(block: ImageBlock): Promise<MonoRaster> {
  if (!block.dataUrl) {
    const c = createWhiteCanvas(PRINTER_WIDTH_PX, 56);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.font = `500 16px ${FONT_MAP.mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Drop or select an image', PRINTER_WIDTH_PX / 2, 28);
    return canvasToMono(c);
  }

  const img = await loadImage(block.dataUrl);
  const scale = PRINTER_WIDTH_PX / img.naturalWidth;
  const maxHeightPx = Math.max(40, Math.round(block.maxHeightMm * DOTS_PER_MM));
  const rawH = Math.max(1, Math.round(img.naturalHeight * scale));
  const targetH = Math.min(rawH, maxHeightPx);
  const targetW =
    rawH > maxHeightPx ? Math.max(1, Math.round(img.naturalWidth * (targetH / img.naturalHeight))) : PRINTER_WIDTH_PX;

  const canvas = createWhiteCanvas(PRINTER_WIDTH_PX, targetH);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const offsetX = Math.round((PRINTER_WIDTH_PX - targetW) / 2);
  ctx.drawImage(img, offsetX, 0, targetW, targetH);

  const imgData = ctx.getImageData(0, 0, PRINTER_WIDTH_PX, targetH);
  return ditherRgbaToMono(imgData.data, PRINTER_WIDTH_PX, targetH, {
    method: block.dither,
    contrast: block.contrast,
    brightness: block.brightness,
    gamma: block.gamma,
    invert: block.invert,
  });
}

export interface RenderedBlock {
  raster: MonoRaster;
  trimmedPx: number;
}

export async function renderBlockToMono(
  block: PrintBlock,
  autoTrimGlobal: boolean,
): Promise<RenderedBlock> {
  let raster: MonoRaster;

  if (block.type === 'image') {
    raster = await renderImageBlock(block);
  } else {
    let canvas: HTMLCanvasElement;
    switch (block.type) {
      case 'note':
        canvas = renderNoteBlock(block);
        break;
      case 'checklist':
        canvas = renderChecklistBlock(block);
        break;
      case 'label':
        canvas = renderLabelBlock(block);
        break;
      case 'qr':
        canvas = renderQrBlock(block);
        break;
      case 'barcode':
        canvas = renderBarcodeBlock(block);
        break;
    }
    raster = canvasToMono(canvas);
  }

  if (autoTrimGlobal && block.trimWhitespace) {
    const trimmed = trimVerticalWhitespace(raster, 2);
    return {
      raster: trimmed.raster,
      trimmedPx: trimmed.trimmedTop + trimmed.trimmedBottom,
    };
  }

  return { raster, trimmedPx: 0 };
}
