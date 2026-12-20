import type {
  BarcodeBlock,
  CalendarBlock,
  ChecklistBlock,
  DividerBlock,
  ImageBlock,
  LabelBlock,
  NoteBlock,
  PrintBlock,
  QrBlock,
  SketchBlock,
  TableBlock,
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
import { parseChecklistLines, parseTableRows } from './listItems';

const FONT_MAP = {
  mono: '"IBM Plex Mono", "Courier New", monospace',
  sans: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
} as const;

const MONTH_NAMES = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
];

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
  if (block.showTimestamp) totalH += 20;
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
    ctx.font = `600 14px ${FONT_MAP.mono}`;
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
  const style = block.style ?? 'square';
  const textOffset = style === 'number' ? Math.max(22, Math.round(block.fontSize * 1.3)) : boxSize + 7;
  const lineH = Math.round(block.fontSize * (block.compact ? 1.15 : 1.38));
  const itemGap = block.compact ? 3 : 7;

  const parsed = parseChecklistLines(block.itemsText).filter(
    (entry) => !(block.hideChecked && entry.kind === 'item' && entry.checked),
  );

  const measure = createWhiteCanvas(W, 20).getContext('2d')!;
  measure.font = `600 ${block.fontSize}px ${FONT_MAP.sans}`;

  // Group into section segments so # SECTION headers span full width cleanly
  type LayoutRow =
    | { kind: 'section'; text: string; height: number }
    | { kind: 'divider'; height: number }
    | {
        kind: 'items';
        height: number;
        items: Array<{ num: number; checked: boolean; lines: string[] }>;
      };

  const rows: LayoutRow[] = [];
  let pendingItems: Array<{ num: number; checked: boolean; lines: string[]; height: number }> = [];
  let itemNum = 1;

  const flushItems = () => {
    for (let i = 0; i < pendingItems.length; i += colCount) {
      const slice = pendingItems.slice(i, i + colCount);
      const maxH = Math.max(...slice.map((s) => s.height));
      rows.push({ kind: 'items', height: maxH, items: slice });
    }
    pendingItems = [];
  };

  for (const entry of parsed) {
    if (entry.kind === 'section') {
      flushItems();
      rows.push({ kind: 'section', text: entry.text, height: 22 });
    } else if (entry.kind === 'divider') {
      flushItems();
      rows.push({ kind: 'divider', height: 9 });
    } else {
      const lines = wrapText(measure, entry.text, colW - textOffset);
      pendingItems.push({
        num: itemNum++,
        checked: entry.checked,
        lines,
        height: Math.max(boxSize + 2, lines.length * lineH),
      });
    }
  }
  flushItems();

  if (rows.length === 0) {
    rows.push({
      kind: 'items',
      height: lineH,
      items: [{ num: 1, checked: false, lines: ['No remaining items'] }],
    });
  }

  let totalH = padY;
  const hasHeader = Boolean(block.title.trim()) || block.showDate;
  if (hasHeader) totalH += 28;
  for (const r of rows) {
    totalH += r.height + (r.kind === 'items' ? itemGap : 2);
  }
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
      ctx.font = `600 14px ${FONT_MAP.mono}`;
      ctx.textAlign = 'right';
      ctx.fillText(formatShortDate(), W - padX, y + 4);
    }
    y += 23;
    ctx.fillRect(padX, y, W - padX * 2, 2);
    y += 5;
  }

  ctx.lineWidth = 2;
  for (const row of rows) {
    if (row.kind === 'section') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(padX, y + 2, W - padX * 2, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 12px ${FONT_MAP.mono}`;
      ctx.textAlign = 'left';
      ctx.fillText(row.text.toUpperCase(), padX + 5, y + 5, W - padX * 2 - 10);
      ctx.fillStyle = '#000000';
      y += row.height + 2;
      continue;
    }

    if (row.kind === 'divider') {
      ctx.save();
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(padX, y + 4);
      ctx.lineTo(W - padX, y + 4);
      ctx.stroke();
      ctx.restore();
      y += row.height + 2;
      continue;
    }

    ctx.font = `600 ${block.fontSize}px ${FONT_MAP.sans}`;
    ctx.textAlign = 'left';
    row.items.forEach((item, c) => {
      const x = padX + c * (colW + gapCol);
      const boxY = y + Math.max(0, Math.round((lineH - boxSize) / 2) - 1);

      if (style === 'square') {
        ctx.strokeRect(x + 1, boxY, boxSize, boxSize);
        if (item.checked) {
          ctx.beginPath();
          ctx.moveTo(x + 3, boxY + boxSize / 2);
          ctx.lineTo(x + boxSize / 2, boxY + boxSize - 3);
          ctx.lineTo(x + boxSize - 2, boxY + 3);
          ctx.stroke();
        }
      } else if (style === 'circle') {
        ctx.beginPath();
        ctx.arc(x + 1 + boxSize / 2, boxY + boxSize / 2, boxSize / 2 - 1, 0, Math.PI * 2);
        ctx.stroke();
        if (item.checked) {
          ctx.beginPath();
          ctx.arc(x + 1 + boxSize / 2, boxY + boxSize / 2, boxSize / 2 - 4, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (style === 'dash') {
        ctx.fillRect(x + 2, boxY + Math.round(boxSize / 2) - 1, Math.max(6, boxSize - 4), 2);
      } else {
        ctx.font = `700 ${Math.max(12, block.fontSize - 1)}px ${FONT_MAP.mono}`;
        ctx.fillText(`${item.num}.`, x, y);
        ctx.font = `600 ${block.fontSize}px ${FONT_MAP.sans}`;
      }

      let ly = y;
      for (const line of item.lines) {
        ctx.fillText(line, x + textOffset, ly);
        if (item.checked) {
          const tw = Math.min(colW - textOffset, ctx.measureText(line).width);
          ctx.fillRect(x + textOffset, ly + Math.round(lineH * 0.48), tw, 2);
        }
        ly += lineH;
      }
    });
    y += row.height + itemGap;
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

  const drawContent = (w: number) => {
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
  };

  ctx.save();
  ctx.translate(cellX + cellW / 2, cellY + cellH / 2);
  if (block.rotate90) {
    ctx.rotate(-Math.PI / 2);
    drawContent(cellH);
  } else {
    drawContent(cellW);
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
      ctx.font = `600 14px ${FONT_MAP.mono}`;
      ctx.fillText(block.value.trim() || '000000', cx + cellW / 2, y, cellW - 8);
    }
  }

  return canvas;
}

function renderCalendarBlock(block: CalendarBlock): HTMLCanvasElement {
  const W = PRINTER_WIDTH_PX;
  const pad = block.border ? 10 : 6;

  if (block.mode === 'agenda') {
    const lines = block.agendaText
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const safeLines = lines.length > 0 ? lines : ['09:00 Plan day'];
    const rowH = 26;
    const headerH = block.title.trim() ? 28 : 4;
    const totalH = pad + headerH + safeLines.length * rowH + pad;
    const canvas = createWhiteCanvas(W, totalH);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.strokeStyle = '#000000';
    ctx.textBaseline = 'top';

    if (block.border) {
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, W - 4, totalH - 4);
    }

    let y = pad;
    if (block.title.trim()) {
      ctx.font = `700 18px ${FONT_MAP.sans}`;
      ctx.textAlign = 'left';
      ctx.fillText(block.title.trim(), pad, y);
      ctx.font = `600 13px ${FONT_MAP.mono}`;
      ctx.textAlign = 'right';
      ctx.fillText(formatShortDate(), W - pad, y + 3);
      y += 22;
      ctx.fillRect(pad, y, W - pad * 2, 2);
      y += 6;
    }

    safeLines.forEach((entry, idx) => {
      const m = entry.match(/^(\d{1,2}:\d{2}|\d{1,2}[ap]m)\s+(.*)$/i);
      const time = m ? m[1] : '';
      const label = m ? m[2] : entry;
      let tx = pad;

      if (block.showCheckboxes) {
        ctx.lineWidth = 1.8;
        ctx.strokeRect(tx, y + 4, 13, 13);
        tx += 20;
      }
      if (time) {
        ctx.font = `700 14px ${FONT_MAP.mono}`;
        ctx.textAlign = 'left';
        ctx.fillText(time, tx, y + 3);
        tx += 56;
      }
      ctx.font = `600 15px ${FONT_MAP.sans}`;
      ctx.textAlign = 'left';
      ctx.fillText(label, tx, y + 2, W - pad - tx);

      if (idx < safeLines.length - 1) {
        ctx.save();
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(pad, y + rowH - 2);
        ctx.lineTo(W - pad, y + rowH - 2);
        ctx.stroke();
        ctx.restore();
      }
      y += rowH;
    });

    return canvas;
  }

  // Month grid mode
  const year = Math.max(2000, Math.min(2099, block.year));
  const monthIdx = Math.max(0, Math.min(11, block.month - 1));
  const firstDate = new Date(year, monthIdx, 1);
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const rawFirstDay = firstDate.getDay(); // 0=Sun..6=Sat
  const offset = block.mondayStart ? (rawFirstDay + 6) % 7 : rawFirstDay;
  const weeks = Math.ceil((offset + daysInMonth) / 7);

  const cellW = Math.floor((W - pad * 2) / 7);
  const headerH = 26;
  const dowH = 20;
  const rowH = 24;
  const totalH = pad + headerH + dowH + weeks * rowH + pad;

  const canvas = createWhiteCanvas(W, totalH);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';

  if (block.border) {
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, W - 4, totalH - 4);
  }

  let y = pad;
  ctx.font = `700 18px ${FONT_MAP.sans}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`${MONTH_NAMES[monthIdx]} ${year}`, W / 2, y);
  y += headerH - 4;
  ctx.fillRect(pad, y, W - pad * 2, 2);
  y += 4;

  const dows = block.mondayStart
    ? ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
    : ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  ctx.font = `700 12px ${FONT_MAP.mono}`;
  ctx.textBaseline = 'middle';
  for (let c = 0; c < 7; c++) {
    ctx.fillText(dows[c], pad + c * cellW + cellW / 2, y + dowH / 2);
  }
  y += dowH;

  for (let w = 0; w < weeks; w++) {
    for (let c = 0; c < 7; c++) {
      const day = w * 7 + c - offset + 1;
      if (day < 1 || day > daysInMonth) continue;
      const cx = pad + c * cellW;
      const isHi = block.highlightDay === day;
      if (isHi) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(cx + 6, y + 2, cellW - 12, rowH - 4);
        ctx.fillStyle = '#FFFFFF';
      } else {
        ctx.fillStyle = '#000000';
      }
      ctx.font = isHi ? `700 14px ${FONT_MAP.mono}` : `600 14px ${FONT_MAP.mono}`;
      ctx.fillText(String(day), cx + cellW / 2, y + rowH / 2);
    }
    y += rowH;
  }

  return canvas;
}

function renderTableBlock(block: TableBlock): HTMLCanvasElement {
  const W = PRINTER_WIDTH_PX;
  const pad = block.border ? 10 : 6;
  const { rows, total } = parseTableRows(block.rowsText);
  const safeRows = rows.length > 0 ? rows : [{ key: 'Item', value: '0.00', numericValue: 0 }];
  const rowH = Math.round(block.fontSize * 1.48);
  const headerH = block.title.trim() ? 28 : 0;
  const totalH =
    pad + headerH + safeRows.length * rowH + (block.showTotal ? rowH + 6 : 0) + pad;

  const canvas = createWhiteCanvas(W, totalH);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'middle';

  if (block.border) {
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, W - 4, totalH - 4);
  }

  let y = pad;
  if (block.title.trim()) {
    ctx.font = `700 17px ${FONT_MAP.sans}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(block.title.trim(), pad, y, W - pad * 2);
    y += 22;
    ctx.fillRect(pad, y, W - pad * 2, 2);
    y += 6;
  }

  ctx.textBaseline = 'middle';
  safeRows.forEach((row, idx) => {
    if (block.zebra && idx % 2 === 1) {
      ctx.save();
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(pad, y + rowH);
      ctx.lineTo(W - pad, y + rowH);
      ctx.stroke();
      ctx.restore();
    }
    ctx.font = `600 ${block.fontSize}px ${FONT_MAP.sans}`;
    ctx.textAlign = 'left';
    ctx.fillText(row.key, pad + 2, y + rowH / 2, (W - pad * 2) * 0.6);

    ctx.font = `700 ${block.fontSize}px ${FONT_MAP.mono}`;
    ctx.textAlign = 'right';
    ctx.fillText(row.value, W - pad - 2, y + rowH / 2, (W - pad * 2) * 0.42);
    y += rowH;
  });

  if (block.showTotal) {
    ctx.fillRect(pad, y + 2, W - pad * 2, 2);
    y += 6;
    ctx.font = `700 ${block.fontSize + 1}px ${FONT_MAP.sans}`;
    ctx.textAlign = 'left';
    ctx.fillText(block.totalLabel.trim() || 'TOTAL', pad + 2, y + rowH / 2);
    ctx.font = `700 ${block.fontSize + 1}px ${FONT_MAP.mono}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${block.currency}${total.toFixed(2)}`, W - pad - 2, y + rowH / 2);
  }

  return canvas;
}

function renderDividerBlock(block: DividerBlock): HTMLCanvasElement {
  const W = PRINTER_WIDTH_PX;
  const h = Math.max(12, Math.round(block.heightMm * DOTS_PER_MM));
  const canvas = createWhiteCanvas(W, h);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';

  if (block.style === 'space') {
    return canvas;
  }

  if (block.style === 'ruler') {
    const startX = 14;
    const maxMm = Math.floor((W - startX * 2) / DOTS_PER_MM);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(startX, 4);
    ctx.lineTo(startX + Math.round(maxMm * DOTS_PER_MM), 4);
    ctx.stroke();

    ctx.font = `700 12px ${FONT_MAP.mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let mm = 0; mm <= maxMm; mm++) {
      const tx = Math.round(startX + mm * DOTS_PER_MM);
      const isCm = mm % 10 === 0;
      const isHalf = mm % 5 === 0;
      const tickH = isCm ? 24 : isHalf ? 15 : 8;
      ctx.fillRect(tx, 4, isCm ? 2 : 1, tickH);
      if (isCm) {
        ctx.fillText(String(mm), tx, 30);
      }
    }
    return canvas;
  }

  const midY = Math.round(h / 2);
  const hasLabel = Boolean(block.label.trim());
  const drawRule = (x1: number, x2: number) => {
    if (x2 <= x1) return;
    ctx.save();
    if (block.style === 'dashed') {
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(x1, midY);
      ctx.lineTo(x2, midY);
      ctx.stroke();
    } else if (block.style === 'dots') {
      for (let x = x1; x <= x2; x += 10) {
        ctx.fillRect(x, midY - 1, 3, 3);
      }
    } else if (block.style === 'double') {
      ctx.fillRect(x1, midY - 3, x2 - x1, 2);
      ctx.fillRect(x1, midY + 2, x2 - x1, 2);
    } else {
      ctx.fillRect(x1, midY - 1, x2 - x1, 2);
    }
    ctx.restore();
  };

  if (hasLabel) {
    ctx.font = `700 13px ${FONT_MAP.mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labelText = ` ${block.label.trim().toUpperCase()} `;
    const tw = ctx.measureText(labelText).width;
    const gapHalf = Math.ceil(tw / 2) + 4;
    drawRule(8, W / 2 - gapHalf);
    drawRule(W / 2 + gapHalf, W - 8);
    ctx.fillText(labelText, W / 2, midY);
  } else {
    drawRule(6, W - 6);
  }

  return canvas;
}

async function renderSketchBlock(block: SketchBlock): Promise<MonoRaster> {
  const W = PRINTER_WIDTH_PX;
  const headerH = block.title.trim() ? 24 : 0;
  const H = headerH + Math.max(60, Math.min(480, block.heightPx));
  const canvas = createWhiteCanvas(W, H);
  const ctx = canvas.getContext('2d')!;

  if (block.dataUrl) {
    try {
      const img = await loadImage(block.dataUrl);
      ctx.drawImage(img, 0, headerH, W, H - headerH);
    } catch {
      // ignore missing sketch
    }
  } else {
    ctx.fillStyle = '#000000';
    ctx.font = `600 14px ${FONT_MAP.mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Draw on the sketch pad in the editor', W / 2, headerH + (H - headerH) / 2);
  }

  if (block.title.trim()) {
    ctx.fillStyle = '#000000';
    ctx.font = `700 15px ${FONT_MAP.sans}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(block.title.trim(), 6, 4);
  }

  if (block.border) {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, W - 4, H - 4);
  }

  return canvasToMono(canvas, 198);
}

async function renderImageBlock(block: ImageBlock): Promise<MonoRaster> {
  if (!block.dataUrl) {
    const c = createWhiteCanvas(PRINTER_WIDTH_PX, 56);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.font = `600 16px ${FONT_MAP.mono}`;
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
  } else if (block.type === 'sketch') {
    raster = await renderSketchBlock(block);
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
      case 'calendar':
        canvas = renderCalendarBlock(block);
        break;
      case 'table':
        canvas = renderTableBlock(block);
        break;
      case 'divider':
        canvas = renderDividerBlock(block);
        break;
    }
    raster = canvasToMono(canvas);
  }

  if (autoTrimGlobal && block.trimWhitespace && block.type !== 'divider') {
    const trimmed = trimVerticalWhitespace(raster, 2);
    return {
      raster: trimmed.raster,
      trimmedPx: trimmed.trimmedTop + trimmed.trimmedBottom,
    };
  }

  return { raster, trimmedPx: 0 };
}
