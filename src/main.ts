import './styles.css';
import type {
  BarcodeBlock,
  BlockType,
  CalendarBlock,
  ChecklistBlock,
  ChecklistStyle,
  CustomTemplate,
  DensityPreset,
  DividerBlock,
  DividerStyle,
  ImageBlock,
  LabelBlock,
  NoteBlock,
  PrintBlock,
  PrintHistoryEntry,
  PrinterSettings,
  QrBlock,
  RollState,
  SketchBlock,
  StripMetrics,
  TableBlock,
} from './types';
import {
  PRINTER_WIDTH_PX,
  buildPrintJob,
  concatBytes,
  type BuiltJob,
} from './protocol/tiny';
import { TinyBlePrinter, isWebBluetoothSupported } from './protocol/bluetooth';
import { monoToCanvas } from './imaging/raster';
import { renderBlockToMono } from './engine/blockRenderer';
import { packStrip } from './engine/stripPacker';
import {
  QUICK_ADD_CATEGORIES,
  parseChecklistLines,
  removeCheckedEntries,
  serializeChecklistEntries,
} from './engine/listItems';
import {
  ECO_TEMPLATES,
  cloneBlocks,
  createBarcodeBlock,
  createCalendarBlock,
  createChecklistBlock,
  createDividerBlock,
  createImageBlock,
  createLabelBlock,
  createNoteBlock,
  createQrBlock,
  createSketchBlock,
  createTableBlock,
  makeId,
} from './engine/templates';
import {
  DEFAULT_ROLL,
  DEFAULT_SETTINGS,
  exportBackupJson,
  loadBlocks,
  loadCustomTemplates,
  loadHistory,
  loadRoll,
  loadSettings,
  parseBackupJson,
  saveBlocks,
  saveCustomTemplates,
  saveHistory,
  saveRoll,
  saveSettings,
} from './engine/storage';
import { icons } from './ui/icons';

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMm(mm: number): string {
  if (mm >= 1000) return `${(mm / 1000).toFixed(2)} m`;
  return `${Math.round(mm)} mm`;
}

function blockTypeIcon(type: BlockType): string {
  switch (type) {
    case 'note':
      return icons.note();
    case 'checklist':
      return icons.check();
    case 'label':
      return icons.tag();
    case 'qr':
      return icons.qr();
    case 'barcode':
      return icons.barcode();
    case 'image':
      return icons.image();
    case 'calendar':
      return icons.calendar();
    case 'table':
      return icons.table();
    case 'divider':
      return icons.divider();
    case 'sketch':
      return icons.sketch();
  }
}

function blockSummary(block: PrintBlock): { title: string; sub: string } {
  switch (block.type) {
    case 'note':
      return {
        title: block.title.trim() || block.text.split('\n')[0]?.trim() || 'Note',
        sub: `Note · ${block.fontSize}px ${block.fontFamily}`,
      };
    case 'checklist': {
      const entries = parseChecklistLines(block.itemsText);
      const itemCount = entries.filter((e) => e.kind === 'item').length;
      const doneCount = entries.filter((e) => e.kind === 'item' && e.checked).length;
      return {
        title: block.title.trim() || 'Checklist',
        sub: `${itemCount} items${doneCount ? ` (${doneCount} done)` : ''} · ${block.columns}-col`,
      };
    }
    case 'label':
      return {
        title: block.text.trim() || 'Label',
        sub: `${block.repeatUp}-up${block.rotate90 ? ' · 90° flag' : ''}${block.invert ? ' · inverted' : ''}`,
      };
    case 'qr':
      return {
        title:
          block.preset === 'wifi'
            ? `Wi-Fi: ${block.wifiSsid || 'Network'}`
            : block.preset === 'vcard'
              ? block.vcardName || 'Contact QR'
              : block.caption.trim() || block.payload.slice(0, 28) || 'QR Code',
        sub: `QR ${block.preset.toUpperCase()} · ${block.sideBySide ? 'side-by-side' : 'stacked'}`,
      };
    case 'barcode':
      return {
        title: block.label.trim() || block.value || 'Barcode',
        sub: `Code 128 · ${block.repeatUp}-up`,
      };
    case 'image':
      return {
        title: block.filename || 'Image',
        sub: `Dither: ${block.dither} · max ${block.maxHeightMm} mm`,
      };
    case 'calendar':
      return {
        title:
          block.mode === 'month'
            ? `Calendar ${block.year}-${String(block.month).padStart(2, '0')}`
            : block.title.trim() || 'Daily Agenda',
        sub: block.mode === 'month' ? 'Compact month grid' : 'Time-block schedule',
      };
    case 'table': {
      const rows = block.rowsText.split('\n').filter((l) => l.trim()).length;
      return {
        title: block.title.trim() || 'Table / Spec',
        sub: `${rows} rows${block.showTotal ? ' · auto-total' : ''}`,
      };
    }
    case 'divider':
      return {
        title: block.style === 'ruler' ? 'Metric Ruler (0–45 mm)' : `Divider (${block.style})`,
        sub: `${block.heightMm} mm${block.label.trim() ? ` · ${block.label.trim()}` : ''}`,
      };
    case 'sketch':
      return {
        title: block.title.trim() || 'Sketch / Doodle',
        sub: `Freehand · ${Math.round(block.heightPx / 7.87)} mm tall`,
      };
  }
}

interface AppState {
  blocks: PrintBlock[];
  selectedId: string | null;
  showTemplates: boolean;
  templateCategory: string;
  quickAddCategory: string;
  customTemplates: CustomTemplate[];
  settings: PrinterSettings;
  roll: RollState;
  history: PrintHistoryEntry[];
  drawerOpen: boolean;
  drawerTab: 'settings' | 'roll' | 'history' | 'gatt';
  mobileView: 'compose' | 'preview';
  printProgress: number;
  isSimulating: boolean;
  toastText: string;
}

const initialBlocks = loadBlocks();

const state: AppState = {
  blocks: initialBlocks,
  selectedId: initialBlocks[0]?.id ?? null,
  showTemplates: false,
  templateCategory: 'All',
  quickAddCategory: QUICK_ADD_CATEGORIES[0].id,
  customTemplates: loadCustomTemplates(),
  settings: loadSettings(),
  roll: loadRoll(),
  history: loadHistory(),
  drawerOpen: false,
  drawerTab: 'settings',
  mobileView: 'compose',
  printProgress: 0,
  isSimulating: false,
  toastText: '',
};

let lastMetrics: StripMetrics | null = null;
let lastJob: BuiltJob | null = null;
let lastPreviewCanvas: HTMLCanvasElement | null = null;
let previewToken = 0;
let previewTimer: number | null = null;
let toastTimer: number | null = null;
const sketchUndoMap = new Map<string, string[]>();

const printer = new TinyBlePrinter(() => {
  updateTopbarStatus();
  if (state.drawerOpen && state.drawerTab === 'gatt') {
    renderDrawerBody();
  }
});

const root = document.getElementById('app')!;

function showToast(msg: string): void {
  state.toastText = msg;
  const existing = document.querySelector<HTMLElement>('.toast');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.remove();
    state.toastText = '';
  }, 2600);
}

function getSelectedBlock(): PrintBlock | null {
  return state.blocks.find((b) => b.id === state.selectedId) ?? null;
}

function applyDensityPreset(preset: DensityPreset): void {
  state.settings.densityPreset = preset;
  if (preset === 'eco') {
    state.settings.blackening = 2;
    state.settings.energy = 5500;
    state.settings.speed = 28;
  } else if (preset === 'balanced') {
    state.settings.blackening = 3;
    state.settings.energy = 7500;
    state.settings.speed = 22;
  } else if (preset === 'dark') {
    state.settings.blackening = 5;
    state.settings.energy = 9500;
    state.settings.speed = 14;
  }
  saveSettings(state.settings);
  renderActionDock();
  schedulePreviewRefresh();
  if (state.drawerOpen && state.drawerTab === 'settings') renderDrawerBody();
}

function determineIsTextMode(): boolean {
  if (state.settings.printMode === 'text') return true;
  if (state.settings.printMode === 'image') return false;
  return !state.blocks.some((b) => b.type === 'image' || b.type === 'sketch');
}

function schedulePreviewRefresh(delay = 35): void {
  if (previewTimer) window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(() => {
    void refreshPreview();
  }, delay);
}

async function refreshPreview(): Promise<void> {
  const token = ++previewToken;
  const rendered = [];
  for (const block of state.blocks) {
    rendered.push(await renderBlockToMono(block, state.settings.autoTrimGlobal));
    if (token !== previewToken) return;
  }

  const packed = packStrip(rendered, state.settings);
  lastMetrics = packed.metrics;

  if (packed.raster.height > 0) {
    lastPreviewCanvas = monoToCanvas(packed.raster);
    lastJob = buildPrintJob({
      pixels: packed.raster.pixels,
      width: packed.raster.width,
      height: packed.raster.height,
      variant: state.settings.protocolVariant,
      encoding: state.settings.lineEncoding,
      isText: determineIsTextMode(),
      blackening: state.settings.blackening,
      energy: state.settings.energy,
      speed: state.settings.speed,
      lsbFirst: state.settings.lsbFirst,
      preRetractDots: state.settings.preRetractDots,
      postFeedSteps: state.settings.postFeedSteps,
      postFeedPadding: state.settings.postFeedPadding,
      chunkSize: state.settings.chunkSize,
      writeDelayMs: state.settings.writeDelayMs,
    });
  } else {
    lastPreviewCanvas = null;
    lastJob = null;
  }

  renderMetricsBar();
  renderStage();
  renderPacketSummary();
}

function updateTopbarStatus(): void {
  const dot = document.getElementById('status-dot');
  const label = document.getElementById('connect-label');
  if (dot && label) {
    dot.className = `status-dot ${printer.status}`;
    if (printer.status === 'connected') {
      label.textContent = printer.gattSummary?.deviceName ?? 'Connected';
    } else if (printer.status === 'connecting') {
      label.textContent = 'Connecting…';
    } else if (printer.status === 'printing') {
      label.textContent = 'Printing…';
    } else if (printer.status === 'paused') {
      label.textContent = 'Buffer pause…';
    } else {
      label.textContent = 'Connect AW-68';
    }
  }

  const rollFill = document.getElementById('roll-bar-fill');
  const rollText = document.getElementById('roll-pill-text');
  const savedBadge = document.getElementById('saved-badge');
  const remainMm = Math.max(0, state.roll.rollLengthMm - state.roll.usedMm);
  const pct =
    state.roll.rollLengthMm > 0
      ? Math.max(0, Math.min(100, (remainMm / state.roll.rollLengthMm) * 100))
      : 0;
  if (rollFill) {
    rollFill.style.width = `${pct.toFixed(1)}%`;
    rollFill.classList.toggle('low', pct < 15);
  }
  if (rollText) rollText.textContent = `${formatMm(remainMm)} left`;
  if (savedBadge) savedBadge.innerHTML = `${icons.leaf(13)} ${formatMm(state.roll.savedMm)} saved`;
}

function renderMetricsBar(): void {
  const el = document.getElementById('savings-bar');
  if (!el || !lastMetrics) return;
  const m = lastMetrics;
  const copies = Math.max(1, state.settings.copies || 1);
  const inkPct = Math.round(m.blackInkRatio * 100);
  el.innerHTML = `
    <div class="metric-cell">
      <span class="metric-label">Packed strip${copies > 1 ? ` ×${copies}` : ''}</span>
      <span class="metric-val">${(m.totalMm * copies).toFixed(0)} mm</span>
      <span class="metric-sub">${m.contentMm.toFixed(0)} content + ${m.tailFeedMm.toFixed(0)} tail</span>
    </div>
    <div class="metric-cell">
      <span class="metric-label">If printed 1-by-1</span>
      <span class="metric-val">${(m.baselineSingleMm * copies).toFixed(0)} mm</span>
      <span class="metric-sub">${m.itemCount * copies}× tear feed</span>
    </div>
    <div class="metric-cell">
      <span class="metric-label">Paper saved</span>
      <span class="metric-val eco">${m.savedPercent}%</span>
      <span class="metric-sub">${(m.savedMm * copies).toFixed(0)} mm less</span>
    </div>
    <div class="metric-cell">
      <span class="metric-label">Heat fill</span>
      <span class="metric-val">${inkPct}%</span>
      <span class="metric-sub">${m.trimmedPx}px trimmed</span>
    </div>
  `;
}

function renderStage(): void {
  const stage = document.getElementById('stage-content');
  if (!stage) return;

  if (!lastPreviewCanvas || !lastMetrics || lastMetrics.heightPx === 0) {
    stage.innerHTML = `<div class="stage-empty">Queue is empty. Add a note, list, label, QR card, calendar, table, or sketch.</div>`;
    return;
  }

  const m = lastMetrics;
  const displayWidthPx = 288;
  const scale = displayWidthPx / PRINTER_WIDTH_PX;
  const canvasDisplayH = Math.max(24, Math.round(m.heightPx * scale));
  const tailDisplayH = Math.max(
    18,
    Math.round((m.tailFeedMm / (m.contentMm || 1)) * canvasDisplayH),
  );

  const totalDisplayH = canvasDisplayH + tailDisplayH;
  const pxPerMmDisplay = canvasDisplayH / Math.max(1, m.contentMm);
  const maxMm = Math.ceil(m.totalMm / 10) * 10;
  const ticks: string[] = [];
  const stepMm = m.totalMm > 140 ? 20 : 10;
  for (let mm = 0; mm <= maxMm; mm += stepMm) {
    const topPx = Math.round(mm * pxPerMmDisplay) + 6;
    if (topPx <= totalDisplayH + 8) {
      ticks.push(`<div class="ruler-tick" style="top:${topPx}px">${mm}</div>`);
    }
  }

  stage.innerHTML = `
    <div class="printer-slot" aria-hidden="true"></div>
    <div class="strip-wrap">
      <div class="ruler" style="height:${totalDisplayH + 12}px" aria-hidden="true">
        ${ticks.join('')}
      </div>
      <div class="paper-sheet" id="paper-sheet">
        <div id="canvas-slot"></div>
        <div class="tear-zone" style="height:${tailDisplayH}px">
          ${m.tailFeedMm.toFixed(0)} mm tear zone${state.settings.preRetractDots > 0 ? ` · -${state.settings.preRetractDots}d retract` : ''}
        </div>
        <div class="paper-edge" aria-hidden="true"></div>
        <div class="print-progress-overlay" id="scanline" style="display:${state.printProgress > 0 && state.printProgress < 1 ? 'block' : 'none'};top:${Math.round(state.printProgress * 100)}%"></div>
      </div>
    </div>
  `;

  const slot = document.getElementById('canvas-slot');
  if (slot && lastPreviewCanvas) {
    slot.appendChild(lastPreviewCanvas);
  }
}

function renderPacketSummary(): void {
  const el = document.getElementById('packet-summary');
  if (!el) return;
  if (!lastJob) {
    el.textContent = 'Ready · 384 dots / 48.8 mm printable width · 200 dpi';
    return;
  }
  const s = lastJob.stats;
  const copies = Math.max(1, state.settings.copies || 1);
  const kb = ((s.totalBytes * copies) / 1024).toFixed(1);
  el.innerHTML = `
    <span>${s.packetCount * copies} pkts · <strong>${kb} KB</strong> (${s.rleRows} RLE / ${s.rawRows} raw${s.compressionSavedPercent > 0 ? `, -${s.compressionSavedPercent}%` : ''})</span>
    <span>~${(s.estimatedSeconds * copies).toFixed(1)}s · ${state.settings.protocolVariant === 'tiny' ? 'Tiny x5 (51 78)' : 'Tiny (12 51 78)'}</span>
  `;
}

function renderQueue(): void {
  const list = document.getElementById('queue-list');
  const count = document.getElementById('queue-count');
  if (count)
    count.textContent = `${state.blocks.length} ${state.blocks.length === 1 ? 'item' : 'items'}`;
  if (!list) return;

  if (state.blocks.length === 0) {
    list.innerHTML = `<div class="queue-empty">Nothing queued yet. Pick a block type above to start packing your strip.</div>`;
    return;
  }

  list.innerHTML = state.blocks
    .map((block, idx) => {
      const info = blockSummary(block);
      const selected = !state.showTemplates && block.id === state.selectedId;
      return `
        <div class="queue-item ${selected ? 'selected' : ''}" data-select-id="${block.id}">
          <span class="queue-type-badge">${blockTypeIcon(block.type)}</span>
          <div class="queue-meta">
            <div class="queue-title">${esc(info.title)}</div>
            <div class="queue-sub">${esc(info.sub)}</div>
          </div>
          <div class="queue-controls">
            <button type="button" class="btn btn-ghost btn-icon" data-act="up" data-id="${block.id}" title="Move up" ${idx === 0 ? 'disabled' : ''}>${icons.up()}</button>
            <button type="button" class="btn btn-ghost btn-icon" data-act="down" data-id="${block.id}" title="Move down" ${idx === state.blocks.length - 1 ? 'disabled' : ''}>${icons.down()}</button>
            <button type="button" class="btn btn-ghost btn-icon" data-act="dup" data-id="${block.id}" title="Duplicate">${icons.copy()}</button>
            <button type="button" class="btn btn-ghost btn-icon" data-act="del" data-id="${block.id}" title="Remove">${icons.trash()}</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderTemplatesView(container: HTMLElement): void {
  const cats = ['All', ...Array.from(new Set(ECO_TEMPLATES.map((t) => t.category)))];
  const visible =
    state.templateCategory === 'All'
      ? ECO_TEMPLATES
      : ECO_TEMPLATES.filter((t) => t.category === state.templateCategory);

  container.innerHTML = `
    <div class="section-head">
      <span class="section-label">Templates (${ECO_TEMPLATES.length} built-in · ${state.customTemplates.length} saved)</span>
      <button type="button" class="btn btn-sm btn-ghost" id="btn-close-templates">Back to editor</button>
    </div>
    <div class="editor-body">
      <div class="template-save-row">
        <input id="tpl-save-name" class="input" type="text" placeholder="Save current strip as template…" />
        <button type="button" class="btn btn-dark btn-sm" id="btn-save-tpl" ${state.blocks.length === 0 ? 'disabled' : ''}>${icons.save(13)} Save</button>
      </div>

      ${
        state.customTemplates.length > 0
          ? `
            <div class="field">
              <span class="field-label">Saved by you (offline)</span>
              <div class="template-grid">
                ${state.customTemplates
                  .map(
                    (ct) => `
                    <div class="history-item">
                      <div class="history-meta">
                        <div class="history-title">${esc(ct.name)}</div>
                        <div class="history-sub">${ct.blocks.length} items · saved ${esc(ct.createdAt)}</div>
                      </div>
                      <div style="display:flex;gap:4px">
                        <button type="button" class="btn btn-sm" data-load-custom="${ct.id}">Load</button>
                        <button type="button" class="btn btn-sm btn-ghost btn-icon" data-del-custom="${ct.id}" title="Delete">${icons.trash(13)}</button>
                      </div>
                    </div>`,
                  )
                  .join('')}
              </div>
            </div>
          `
          : ''
      }

      <div class="quick-add-tabs">
        ${cats
          .map(
            (c) => `<button type="button" class="qa-tab ${state.templateCategory === c ? 'active' : ''}" data-tpl-cat="${esc(c)}">${esc(c)}</button>`,
          )
          .join('')}
      </div>

      <div class="template-grid">
        ${visible
          .map(
            (t) => `
            <button type="button" class="template-card" data-template-id="${t.id}">
              <div class="template-head">
                <span class="template-name">${esc(t.name)}</span>
                <span class="template-cat">${esc(t.category)}</span>
              </div>
              <span class="template-desc">${esc(t.description)}</span>
              <span class="template-note">${icons.leaf(12)} ${esc(t.savingsNote)}</span>
            </button>
          `,
          )
          .join('')}
      </div>
    </div>
  `;

  document.getElementById('btn-close-templates')?.addEventListener('click', () => {
    state.showTemplates = false;
    renderQueue();
    renderEditor();
  });

  document.getElementById('btn-save-tpl')?.addEventListener('click', () => {
    const inp = document.getElementById('tpl-save-name') as HTMLInputElement | null;
    const name = inp?.value.trim() || `Custom strip (${state.blocks.length} items)`;
    state.customTemplates.unshift({
      id: makeId('tpl'),
      name,
      createdAt: new Date().toLocaleDateString(),
      blocks: cloneBlocks(state.blocks),
    });
    saveCustomTemplates(state.customTemplates);
    renderTemplatesView(container);
    showToast(`Saved template "${name}"`);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-tpl-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.templateCategory = btn.dataset.tplCat!;
      renderTemplatesView(container);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-template-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tpl = ECO_TEMPLATES.find((t) => t.id === btn.dataset.templateId);
      if (!tpl) return;
      state.blocks = tpl.build();
      state.selectedId = state.blocks[0]?.id ?? null;
      state.showTemplates = false;
      persistAndRefresh(true);
      showToast(`Loaded "${tpl.name}"`);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-load-custom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ct = state.customTemplates.find((t) => t.id === btn.dataset.loadCustom);
      if (!ct) return;
      state.blocks = cloneBlocks(ct.blocks);
      state.selectedId = state.blocks[0]?.id ?? null;
      state.showTemplates = false;
      persistAndRefresh(true);
      showToast(`Loaded "${ct.name}"`);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-del-custom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.customTemplates = state.customTemplates.filter((t) => t.id !== btn.dataset.delCustom);
      saveCustomTemplates(state.customTemplates);
      renderTemplatesView(container);
    });
  });
}

function renderChecklistEditorBody(b: ChecklistBlock): string {
  const inputMode = b.inputMode ?? 'interactive';
  const style = b.style ?? 'square';
  const entries = parseChecklistLines(b.itemsText);
  const doneCount = entries.filter((e) => e.kind === 'item' && e.checked).length;
  const activeCat =
    QUICK_ADD_CATEGORIES.find((c) => c.id === state.quickAddCategory) ?? QUICK_ADD_CATEGORIES[0];

  const itemsArea =
    inputMode === 'bulk'
      ? `
        <div class="field">
          <label for="ed-items">Bulk text <span class="field-value"># Section · --- rule · [x] done</span></label>
          <textarea id="ed-items" class="textarea" rows="6" placeholder="# PRODUCE&#10;Spinach&#10;[x] Coffee">${esc(b.itemsText)}</textarea>
        </div>
      `
      : `
        <div class="checklist-items" id="chk-list">
          ${
            entries.length === 0
              ? `<div class="queue-empty" style="padding:10px">No items yet — add one below or tap a quick-add chip.</div>`
              : entries
                  .map((entry, idx) => {
                    if (entry.kind === 'divider') {
                      return `
                        <div class="chk-row divider">
                          <span class="field-value">---</span>
                          <span class="field-value">dashed rule</span>
                          <button type="button" class="btn btn-ghost btn-icon" data-chk-del="${idx}" title="Remove">${icons.x(13)}</button>
                        </div>
                      `;
                    }
                    if (entry.kind === 'section') {
                      return `
                        <div class="chk-row section">
                          <span style="font-family:var(--font-mono);font-size:11px;opacity:0.7">#</span>
                          <input class="chk-input" type="text" data-chk-edit="${idx}" value="${esc(entry.text)}" />
                          <button type="button" class="btn btn-ghost btn-icon" style="color:#E4E4E7" data-chk-del="${idx}" title="Remove">${icons.x(13)}</button>
                        </div>
                      `;
                    }
                    return `
                      <div class="chk-row ${entry.checked ? 'checked' : ''}">
                        <input type="checkbox" data-chk-toggle="${idx}" ${entry.checked ? 'checked' : ''} aria-label="Toggle item" />
                        <input class="chk-input" type="text" data-chk-edit="${idx}" value="${esc(entry.text)}" />
                        <div style="display:flex;gap:1px">
                          <button type="button" class="btn btn-ghost btn-icon" data-chk-up="${idx}" ${idx === 0 ? 'disabled' : ''} title="Move up">${icons.up(12)}</button>
                          <button type="button" class="btn btn-ghost btn-icon" data-chk-del="${idx}" title="Remove">${icons.x(13)}</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>
        <div class="chk-add-row">
          <input id="chk-new-input" class="input" type="text" placeholder="Add item (or # SECTION) & press Enter…" />
          <button type="button" class="btn btn-dark btn-sm" id="btn-chk-add">${icons.plus(13)} Add</button>
          <button type="button" class="btn btn-sm" id="btn-chk-sec" title="Add section header">#</button>
        </div>
        <div class="quick-add-box">
          <div class="quick-add-tabs">
            <span class="field-value" style="align-self:center;margin-right:2px">Quick add:</span>
            ${QUICK_ADD_CATEGORIES.map(
              (c) => `<button type="button" class="qa-tab ${c.id === activeCat.id ? 'active' : ''}" data-qa-cat="${c.id}">${esc(c.label)}</button>`,
            ).join('')}
          </div>
          <div class="quick-add-chips">
            ${activeCat.items
              .map(
                (label) => `<button type="button" class="qa-chip" data-qa-item="${esc(label)}">+ ${esc(label)}</button>`,
              )
              .join('')}
          </div>
        </div>
      `;

  return `
    <div class="field">
      <label for="ed-title">List title</label>
      <input id="ed-title" class="input" type="text" value="${esc(b.title)}" placeholder="GROCERIES" />
    </div>
    <div class="checklist-toolbar">
      <div class="seg-group" style="width:170px">
        <button type="button" class="seg-btn ${inputMode === 'interactive' ? 'active' : ''}" data-set="inputMode" data-val="interactive">Items</button>
        <button type="button" class="seg-btn ${inputMode === 'bulk' ? 'active' : ''}" data-set="inputMode" data-val="bulk">Bulk paste</button>
      </div>
      <div style="display:flex;gap:6px">
        <button type="button" class="btn btn-sm" id="btn-chk-rule" title="Insert dashed divider line">--- Rule</button>
        <button type="button" class="btn btn-sm" id="btn-chk-clear-done" ${doneCount === 0 ? 'disabled' : ''}>Clear done (${doneCount})</button>
      </div>
    </div>
    ${itemsArea}
    <div class="grid-2">
      <div class="field">
        <span class="field-label">Columns <span class="field-value">2-col = 50% paper</span></span>
        <div class="seg-group">
          <button type="button" class="seg-btn ${b.columns === 1 ? 'active' : ''}" data-set-num="columns" data-val="1">1 Col</button>
          <button type="button" class="seg-btn ${b.columns === 2 ? 'active' : ''}" data-set-num="columns" data-val="2">2 Col Eco</button>
        </div>
      </div>
      <div class="field">
        <label for="ed-fontsize">Font size <span class="field-value" id="lbl-fontsize">${b.fontSize}px</span></label>
        <input id="ed-fontsize" type="range" min="13" max="24" step="1" value="${b.fontSize}" />
      </div>
    </div>
    <div class="field">
      <span class="field-label">Bullet style</span>
      <div class="seg-group">
        ${(['square', 'circle', 'dash', 'number'] as ChecklistStyle[])
          .map(
            (st) =>
              `<button type="button" class="seg-btn ${style === st ? 'active' : ''}" data-set="style" data-val="${st}">${st === 'square' ? '☐ Box' : st === 'circle' ? '◯ Dot' : st === 'dash' ? '— Dash' : '1. Num'}</button>`,
          )
          .join('')}
      </div>
    </div>
    <div class="toggle-row">
      <label class="toggle"><input id="ed-compact" type="checkbox" ${b.compact ? 'checked' : ''} /> Compact</label>
      <label class="toggle"><input id="ed-hide-done" type="checkbox" ${b.hideChecked ? 'checked' : ''} /> Hide checked</label>
      <label class="toggle"><input id="ed-date" type="checkbox" ${b.showDate ? 'checked' : ''} /> Date</label>
      <label class="toggle"><input id="ed-trim" type="checkbox" ${b.trimWhitespace ? 'checked' : ''} /> Auto-trim</label>
    </div>
  `;
}

function renderEditor(): void {
  const container = document.getElementById('editor-area');
  if (!container) return;

  if (state.showTemplates) {
    renderTemplatesView(container);
    return;
  }

  const block = getSelectedBlock();
  if (!block) {
    container.innerHTML = `
      <div class="section-head"><span class="section-label">Block Editor</span></div>
      <div class="editor-body"><div class="queue-empty">Select a block in the queue above or add a new one.</div></div>
    `;
    return;
  }

  let bodyHtml = '';

  if (block.type === 'note') {
    const b = block as NoteBlock;
    bodyHtml = `
      <div class="field">
        <label for="ed-title">Header (optional)</label>
        <input id="ed-title" class="input" type="text" value="${esc(b.title)}" placeholder="e.g. REMINDER" />
      </div>
      <div class="field">
        <label for="ed-text">Body <span class="field-value">Use ## heading or - bullet</span></label>
        <textarea id="ed-text" class="textarea" rows="4" placeholder="Write a concise note…">${esc(b.text)}</textarea>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ed-fontsize">Font size <span class="field-value" id="lbl-fontsize">${b.fontSize}px</span></label>
          <input id="ed-fontsize" type="range" min="14" max="42" step="1" value="${b.fontSize}" />
        </div>
        <div class="field">
          <label for="ed-lh">Line spacing <span class="field-value" id="lbl-lh">${b.lineHeight.toFixed(2)}×</span></label>
          <input id="ed-lh" type="range" min="1.05" max="1.6" step="0.02" value="${b.lineHeight}" />
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <span class="field-label">Typeface</span>
          <div class="seg-group">
            ${(['mono', 'sans', 'serif'] as const)
              .map(
                (f) => `<button type="button" class="seg-btn ${b.fontFamily === f ? 'active' : ''}" data-set="fontFamily" data-val="${f}">${f}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="field">
          <span class="field-label">Align</span>
          <div class="seg-group">
            ${(['left', 'center'] as const)
              .map(
                (a) => `<button type="button" class="seg-btn ${b.align === a ? 'active' : ''}" data-set="align" data-val="${a}">${a}</button>`,
              )
              .join('')}
          </div>
        </div>
      </div>
      <div class="toggle-row">
        <label class="toggle"><input id="ed-ts" type="checkbox" ${b.showTimestamp ? 'checked' : ''} /> Timestamp</label>
        <label class="toggle"><input id="ed-border" type="checkbox" ${b.border ? 'checked' : ''} /> Border</label>
        <label class="toggle"><input id="ed-trim" type="checkbox" ${b.trimWhitespace ? 'checked' : ''} /> Auto-trim</label>
      </div>
    `;
  } else if (block.type === 'checklist') {
    bodyHtml = renderChecklistEditorBody(block as ChecklistBlock);
  } else if (block.type === 'label') {
    const b = block as LabelBlock;
    bodyHtml = `
      <div class="grid-2">
        <div class="field">
          <label for="ed-ltext">Main text</label>
          <input id="ed-ltext" class="input" type="text" value="${esc(b.text)}" placeholder="HDMI-2" />
        </div>
        <div class="field">
          <label for="ed-lsub">Subtext</label>
          <input id="ed-lsub" class="input" type="text" value="${esc(b.subtext)}" placeholder="TV / DESK" />
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <span class="field-label">Repeat across roll</span>
          <div class="seg-group">
            ${([1, 2, 3] as const)
              .map(
                (n) => `<button type="button" class="seg-btn ${b.repeatUp === n ? 'active' : ''}" data-set-num="repeatUp" data-val="${n}">${n}-up</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="field">
          <label for="ed-fontsize">Font size <span class="field-value" id="lbl-fontsize">${b.fontSize}px</span></label>
          <input id="ed-fontsize" type="range" min="16" max="48" step="1" value="${b.fontSize}" />
        </div>
      </div>
      <div class="toggle-row">
        <label class="toggle"><input id="ed-rot" type="checkbox" ${b.rotate90 ? 'checked' : ''} /> 90° cable flag</label>
        <label class="toggle"><input id="ed-border" type="checkbox" ${b.border ? 'checked' : ''} /> Border</label>
        <label class="toggle"><input id="ed-inv" type="checkbox" ${b.invert ? 'checked' : ''} /> Invert</label>
        <label class="toggle"><input id="ed-date" type="checkbox" ${b.includeDate ? 'checked' : ''} /> Date stamp</label>
      </div>
    `;
  } else if (block.type === 'qr') {
    const b = block as QrBlock;
    bodyHtml = `
      <div class="field">
        <span class="field-label">QR preset (100% offline)</span>
        <div class="seg-group">
          ${(['url', 'wifi', 'vcard'] as const)
            .map(
              (p) => `<button type="button" class="seg-btn ${b.preset === p ? 'active' : ''}" data-set="preset" data-val="${p}">${p === 'url' ? 'Link / Text' : p === 'wifi' ? 'Wi-Fi Card' : 'Contact'}</button>`,
            )
            .join('')}
        </div>
      </div>
      ${
        b.preset === 'url'
          ? `
            <div class="field">
              <label for="ed-qrpay">URL or text payload</label>
              <input id="ed-qrpay" class="input" type="text" value="${esc(b.payload)}" placeholder="https://…" />
            </div>
          `
          : b.preset === 'wifi'
            ? `
              <div class="grid-2">
                <div class="field">
                  <label for="ed-ssid">Network (SSID)</label>
                  <input id="ed-ssid" class="input" type="text" value="${esc(b.wifiSsid)}" />
                </div>
                <div class="field">
                  <label for="ed-pw">Password</label>
                  <input id="ed-pw" class="input" type="text" value="${esc(b.wifiPassword)}" />
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label for="ed-auth">Security</label>
                  <select id="ed-auth" class="select">
                    <option value="WPA" ${b.wifiAuth === 'WPA' ? 'selected' : ''}>WPA / WPA2 / WPA3</option>
                    <option value="WEP" ${b.wifiAuth === 'WEP' ? 'selected' : ''}>WEP</option>
                    <option value="nopass" ${b.wifiAuth === 'nopass' ? 'selected' : ''}>Open (no password)</option>
                  </select>
                </div>
                <label class="toggle" style="align-self:end;padding-bottom:8px"><input id="ed-hidden" type="checkbox" ${b.wifiHidden ? 'checked' : ''} /> Hidden network</label>
              </div>
            `
            : `
              <div class="grid-2">
                <div class="field"><label for="ed-vn">Full name</label><input id="ed-vn" class="input" type="text" value="${esc(b.vcardName)}" /></div>
                <div class="field"><label for="ed-vo">Org (opt.)</label><input id="ed-vo" class="input" type="text" value="${esc(b.vcardOrg)}" /></div>
              </div>
              <div class="grid-2">
                <div class="field"><label for="ed-vp">Phone</label><input id="ed-vp" class="input" type="text" value="${esc(b.vcardPhone)}" /></div>
                <div class="field"><label for="ed-ve">Email</label><input id="ed-ve" class="input" type="text" value="${esc(b.vcardEmail)}" /></div>
              </div>
            `
      }
      <div class="field">
        <label for="ed-qrcap">Custom caption (optional)</label>
        <input id="ed-qrcap" class="input" type="text" value="${esc(b.caption)}" placeholder="Leave blank for auto caption" />
      </div>
      <div class="field">
        <label for="ed-qrsize">QR size <span class="field-value" id="lbl-qrsize">${b.qrSize}px (~${Math.round(b.qrSize / 7.87)} mm)</span></label>
        <input id="ed-qrsize" type="range" min="112" max="280" step="4" value="${b.qrSize}" />
      </div>
      <div class="toggle-row">
        <label class="toggle"><input id="ed-side" type="checkbox" ${b.sideBySide ? 'checked' : ''} /> Side-by-side (saves paper)</label>
        <label class="toggle"><input id="ed-border" type="checkbox" ${b.border ? 'checked' : ''} /> Border</label>
      </div>
    `;
  } else if (block.type === 'barcode') {
    const b = block as BarcodeBlock;
    bodyHtml = `
      <div class="grid-2">
        <div class="field">
          <label for="ed-bval">Value (Code 128)</label>
          <input id="ed-bval" class="input" type="text" value="${esc(b.value)}" placeholder="BOX-042" />
        </div>
        <div class="field">
          <label for="ed-blbl">Top label</label>
          <input id="ed-blbl" class="input" type="text" value="${esc(b.label)}" placeholder="STORAGE BIN" />
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ed-bh">Bar height <span class="field-value" id="lbl-bh">${b.height}px</span></label>
          <input id="ed-bh" type="range" min="32" max="110" step="2" value="${b.height}" />
        </div>
        <div class="field">
          <span class="field-label">Repeat across roll</span>
          <div class="seg-group">
            <button type="button" class="seg-btn ${b.repeatUp === 1 ? 'active' : ''}" data-set-num="repeatUp" data-val="1">1-up</button>
            <button type="button" class="seg-btn ${b.repeatUp === 2 ? 'active' : ''}" data-set-num="repeatUp" data-val="2">2-up</button>
          </div>
        </div>
      </div>
      <div class="toggle-row">
        <label class="toggle"><input id="ed-btext" type="checkbox" ${b.showText ? 'checked' : ''} /> Show text below bars</label>
        <label class="toggle"><input id="ed-trim" type="checkbox" ${b.trimWhitespace ? 'checked' : ''} /> Auto-trim</label>
      </div>
    `;
  } else if (block.type === 'calendar') {
    const b = block as CalendarBlock;
    bodyHtml = `
      <div class="field">
        <span class="field-label">Mode</span>
        <div class="seg-group">
          <button type="button" class="seg-btn ${b.mode === 'month' ? 'active' : ''}" data-set="mode" data-val="month">Month Grid</button>
          <button type="button" class="seg-btn ${b.mode === 'agenda' ? 'active' : ''}" data-set="mode" data-val="agenda">Time-Block Agenda</button>
        </div>
      </div>
      ${
        b.mode === 'month'
          ? `
            <div class="grid-3">
              <div class="field"><label for="ed-caly">Year</label><input id="ed-caly" class="input" type="number" min="2000" max="2099" value="${b.year}" /></div>
              <div class="field"><label for="ed-calm">Month</label><input id="ed-calm" class="input" type="number" min="1" max="12" value="${b.month}" /></div>
              <div class="field"><label for="ed-cald">Highlight</label><input id="ed-cald" class="input" type="number" min="0" max="31" value="${b.highlightDay}" /></div>
            </div>
            <div class="toggle-row">
              <label class="toggle"><input id="ed-mon" type="checkbox" ${b.mondayStart ? 'checked' : ''} /> Start Monday</label>
              <label class="toggle"><input id="ed-border" type="checkbox" ${b.border ? 'checked' : ''} /> Border</label>
            </div>
          `
          : `
            <div class="field">
              <label for="ed-caltitle">Agenda title</label>
              <input id="ed-caltitle" class="input" type="text" value="${esc(b.title)}" placeholder="TODAY" />
            </div>
            <div class="field">
              <label for="ed-agenda">Schedule <span class="field-value">HH:MM Task</span></label>
              <textarea id="ed-agenda" class="textarea" rows="5">${esc(b.agendaText)}</textarea>
            </div>
            <div class="toggle-row">
              <label class="toggle"><input id="ed-calchk" type="checkbox" ${b.showCheckboxes ? 'checked' : ''} /> Checkboxes</label>
              <label class="toggle"><input id="ed-border" type="checkbox" ${b.border ? 'checked' : ''} /> Border</label>
            </div>
          `
      }
    `;
  } else if (block.type === 'table') {
    const b = block as TableBlock;
    bodyHtml = `
      <div class="field">
        <label for="ed-ttitle">Table header</label>
        <input id="ed-ttitle" class="input" type="text" value="${esc(b.title)}" placeholder="POUR OVER / EXPENSES" />
      </div>
      <div class="field">
        <label for="ed-trows">Rows <span class="field-value">Key | Value per line</span></label>
        <textarea id="ed-trows" class="textarea" rows="5" placeholder="Coffee | 15 g&#10;Water | 250 ml">${esc(b.rowsText)}</textarea>
      </div>
      <div class="grid-3">
        <div class="field">
          <label for="ed-fontsize">Font <span class="field-value" id="lbl-fontsize">${b.fontSize}px</span></label>
          <input id="ed-fontsize" type="range" min="13" max="22" step="1" value="${b.fontSize}" />
        </div>
        <div class="field">
          <label for="ed-tlabel">Total label</label>
          <input id="ed-tlabel" class="input" type="text" value="${esc(b.totalLabel)}" />
        </div>
        <div class="field">
          <label for="ed-tcur">Symbol</label>
          <input id="ed-tcur" class="input" type="text" value="${esc(b.currency)}" placeholder="$" />
        </div>
      </div>
      <div class="toggle-row">
        <label class="toggle"><input id="ed-tsum" type="checkbox" ${b.showTotal ? 'checked' : ''} /> Auto-sum numeric rows</label>
        <label class="toggle"><input id="ed-zebra" type="checkbox" ${b.zebra ? 'checked' : ''} /> Guide lines</label>
        <label class="toggle"><input id="ed-border" type="checkbox" ${b.border ? 'checked' : ''} /> Border</label>
      </div>
    `;
  } else if (block.type === 'divider') {
    const b = block as DividerBlock;
    bodyHtml = `
      <div class="field">
        <span class="field-label">Style</span>
        <div class="seg-group" style="flex-wrap:wrap">
          ${(['dashed', 'solid', 'double', 'dots', 'ruler', 'space'] as DividerStyle[])
            .map(
              (st) => `<button type="button" class="seg-btn ${b.style === st ? 'active' : ''}" data-set="style" data-val="${st}">${st === 'ruler' ? 'mm ruler' : st}</button>`,
            )
            .join('')}
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ed-dlabel">Center label (optional)</label>
          <input id="ed-dlabel" class="input" type="text" value="${esc(b.label)}" placeholder="CUT" />
        </div>
        <div class="field">
          <label for="ed-dh">Height <span class="field-value" id="lbl-dh">${b.heightMm} mm</span></label>
          <input id="ed-dh" type="range" min="2" max="24" step="1" value="${b.heightMm}" />
        </div>
      </div>
    `;
  } else if (block.type === 'sketch') {
    const b = block as SketchBlock;
    bodyHtml = `
      <div class="field">
        <label for="ed-stitle">Title (optional)</label>
        <input id="ed-stitle" class="input" type="text" value="${esc(b.title)}" placeholder="QUICK DIAGRAM" />
      </div>
      <div class="checklist-toolbar">
        <div class="seg-group" style="width:150px">
          <button type="button" class="seg-btn ${b.tool === 'pen' ? 'active' : ''}" data-set="tool" data-val="pen">Pen</button>
          <button type="button" class="seg-btn ${b.tool === 'eraser' ? 'active' : ''}" data-set="tool" data-val="eraser">Eraser</button>
        </div>
        <div class="seg-group" style="width:110px">
          ${([2, 4, 8] as const)
            .map(
              (sz) => `<button type="button" class="seg-btn ${b.brushSize === sz ? 'active' : ''}" data-set-num="brushSize" data-val="${sz}">${sz}px</button>`,
            )
            .join('')}
        </div>
        <div style="display:flex;gap:4px">
          <button type="button" class="btn btn-sm" id="btn-sk-undo" title="Undo stroke">${icons.undo(13)}</button>
          <button type="button" class="btn btn-sm" id="btn-sk-clear">Clear</button>
        </div>
      </div>
      <div class="sketch-wrap">
        <canvas id="sketch-canvas" class="sketch-canvas" width="384" height="${b.heightPx}"></canvas>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ed-skh">Pad height <span class="field-value" id="lbl-skh">${Math.round(b.heightPx / 7.87)} mm</span></label>
          <input id="ed-skh" type="range" min="80" max="320" step="10" value="${b.heightPx}" />
        </div>
        <div class="toggle-row" style="align-self:end;padding-bottom:6px">
          <label class="toggle"><input id="ed-border" type="checkbox" ${b.border ? 'checked' : ''} /> Border</label>
          <label class="toggle"><input id="ed-trim" type="checkbox" ${b.trimWhitespace ? 'checked' : ''} /> Auto-trim</label>
        </div>
      </div>
    `;
  } else if (block.type === 'image') {
    const b = block as ImageBlock;
    bodyHtml = `
      <label class="dropzone" id="img-dropzone">
        ${icons.upload(20)}
        <span><strong>${b.filename ? esc(b.filename) : 'Choose or drop an image'}</strong></span>
        <span class="field-value">Stays 100% local in your browser</span>
        <input id="ed-file" type="file" accept="image/*" hidden />
      </label>
      <div class="field">
        <span class="field-label">Dithering algorithm</span>
        <div class="seg-group">
          ${(['atkinson', 'floyd', 'bayer', 'threshold'] as const)
            .map(
              (d) => `<button type="button" class="seg-btn ${b.dither === d ? 'active' : ''}" data-set="dither" data-val="${d}">${d === 'floyd' ? 'Floyd' : d === 'threshold' ? 'Sharp' : d[0].toUpperCase() + d.slice(1)}</button>`,
            )
            .join('')}
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ed-contrast">Contrast <span class="field-value" id="lbl-contrast">${b.contrast}</span></label>
          <input id="ed-contrast" type="range" min="-80" max="90" step="2" value="${b.contrast}" />
        </div>
        <div class="field">
          <label for="ed-bright">Brightness <span class="field-value" id="lbl-bright">${b.brightness}</span></label>
          <input id="ed-bright" type="range" min="-80" max="80" step="2" value="${b.brightness}" />
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ed-gamma">Gamma <span class="field-value" id="lbl-gamma">${b.gamma.toFixed(2)}</span></label>
          <input id="ed-gamma" type="range" min="0.5" max="2.0" step="0.05" value="${b.gamma}" />
        </div>
        <div class="field">
          <label for="ed-maxh">Max height <span class="field-value" id="lbl-maxh">${b.maxHeightMm} mm</span></label>
          <input id="ed-maxh" type="range" min="20" max="140" step="5" value="${b.maxHeightMm}" />
        </div>
      </div>
      <div class="toggle-row">
        <label class="toggle"><input id="ed-inv" type="checkbox" ${b.invert ? 'checked' : ''} /> Invert</label>
        <label class="toggle"><input id="ed-trim" type="checkbox" ${b.trimWhitespace ? 'checked' : ''} /> Auto-trim</label>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="section-head">
      <span class="section-label">Editing · ${block.type}</span>
      <span class="field-value">384 px wide</span>
    </div>
    <div class="editor-body">${bodyHtml}</div>
  `;

  bindEditorEvents(container, block);
}

function bindSketchCanvas(canvas: HTMLCanvasElement, block: SketchBlock): void {
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (block.dataUrl) {
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.src = block.dataUrl;
  }

  let drawing = false;
  let lastX = 0;
  let lastY = 0;

  const getPos = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  canvas.addEventListener('pointerdown', (e) => {
    const stack = sketchUndoMap.get(block.id) ?? [];
    stack.push(canvas.toDataURL('image/png'));
    if (stack.length > 20) stack.shift();
    sketchUndoMap.set(block.id, stack);

    drawing = true;
    canvas.setPointerCapture(e.pointerId);
    const p = getPos(e);
    lastX = p.x;
    lastY = p.y;
    ctx.fillStyle = block.tool === 'eraser' ? '#FFFFFF' : '#000000';
    ctx.beginPath();
    ctx.arc(p.x, p.y, block.brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = getPos(e);
    ctx.strokeStyle = block.tool === 'eraser' ? '#FFFFFF' : '#000000';
    ctx.lineWidth = block.brushSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    lastX = p.x;
    lastY = p.y;
  });

  const finishStroke = () => {
    if (!drawing) return;
    drawing = false;
    block.dataUrl = canvas.toDataURL('image/png');
    saveBlocks(state.blocks);
    schedulePreviewRefresh(20);
  };

  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);
}

function bindEditorEvents(container: HTMLElement, block: PrintBlock): void {
  const touch = (updateQueue = false) => {
    saveBlocks(state.blocks);
    if (updateQueue) renderQueue();
    schedulePreviewRefresh();
  };

  container.querySelectorAll<HTMLButtonElement>('[data-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.set!;
      (block as unknown as Record<string, unknown>)[key] = btn.dataset.val;
      persistAndRefresh(true);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-set-num]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.setNum!;
      (block as unknown as Record<string, unknown>)[key] = Number(btn.dataset.val);
      persistAndRefresh(true);
    });
  });

  const bindText = (id: string, prop: string, updQ = false) => {
    const el = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`);
    el?.addEventListener('input', () => {
      (block as unknown as Record<string, unknown>)[prop] = el.value;
      touch(updQ);
    });
  };

  const bindNumber = (id: string, prop: string, updQ = false) => {
    const el = container.querySelector<HTMLInputElement>(`#${id}`);
    el?.addEventListener('input', () => {
      (block as unknown as Record<string, unknown>)[prop] = Number(el.value);
      touch(updQ);
    });
  };

  const bindCheck = (id: string, prop: string, updQ = false) => {
    const el = container.querySelector<HTMLInputElement>(`#${id}`);
    el?.addEventListener('change', () => {
      (block as unknown as Record<string, unknown>)[prop] = el.checked;
      touch(updQ);
    });
  };

  const bindRange = (id: string, prop: string, labelId: string, fmt: (v: number) => string) => {
    const el = container.querySelector<HTMLInputElement>(`#${id}`);
    const lbl = container.querySelector<HTMLElement>(`#${labelId}`);
    el?.addEventListener('input', () => {
      const v = Number(el.value);
      (block as unknown as Record<string, unknown>)[prop] = v;
      if (lbl) lbl.textContent = fmt(v);
      touch(false);
    });
  };

  if (block.type === 'note') {
    bindText('ed-title', 'title', true);
    bindText('ed-text', 'text', true);
    bindRange('ed-fontsize', 'fontSize', 'lbl-fontsize', (v) => `${v}px`);
    bindRange('ed-lh', 'lineHeight', 'lbl-lh', (v) => `${v.toFixed(2)}×`);
    bindCheck('ed-ts', 'showTimestamp');
    bindCheck('ed-border', 'border');
    bindCheck('ed-trim', 'trimWhitespace');
  } else if (block.type === 'checklist') {
    bindText('ed-title', 'title', true);
    bindText('ed-items', 'itemsText', true);
    bindRange('ed-fontsize', 'fontSize', 'lbl-fontsize', (v) => `${v}px`);
    bindCheck('ed-compact', 'compact', true);
    bindCheck('ed-hide-done', 'hideChecked', true);
    bindCheck('ed-date', 'showDate');
    bindCheck('ed-trim', 'trimWhitespace');

    const mutateLines = (fn: (entries: ReturnType<typeof parseChecklistLines>) => void) => {
      const entries = parseChecklistLines(block.itemsText);
      fn(entries);
      block.itemsText = serializeChecklistEntries(entries);
      persistAndRefresh(true);
    };

    const addFromInput = (isSection = false) => {
      const inp = container.querySelector<HTMLInputElement>('#chk-new-input');
      const val = inp?.value.trim();
      if (!val) return;
      mutateLines((entries) => {
        if (isSection) {
          entries.push({ kind: 'section', raw: `# ${val}`, text: val.replace(/^#+\s*/, '') });
        } else if (/^#+\s+/.test(val)) {
          entries.push({ kind: 'section', raw: val, text: val.replace(/^#+\s+/, '') });
        } else if (/^-{3,}$/.test(val)) {
          entries.push({ kind: 'divider', raw: '---' });
        } else {
          entries.push({ kind: 'item', raw: val, text: val, checked: false });
        }
      });
      const nextInp = document.getElementById('chk-new-input') as HTMLInputElement | null;
      nextInp?.focus();
    };

    document.getElementById('btn-chk-add')?.addEventListener('click', () => addFromInput(false));
    document.getElementById('btn-chk-sec')?.addEventListener('click', () => addFromInput(true));
    document.getElementById('chk-new-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addFromInput(false);
      }
    });
    document.getElementById('btn-chk-rule')?.addEventListener('click', () => {
      mutateLines((entries) => entries.push({ kind: 'divider', raw: '---' }));
    });
    document.getElementById('btn-chk-clear-done')?.addEventListener('click', () => {
      block.itemsText = removeCheckedEntries(block.itemsText);
      persistAndRefresh(true);
      showToast('Cleared checked items');
    });

    container.querySelectorAll<HTMLInputElement>('[data-chk-toggle]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const idx = Number(cb.dataset.chkToggle);
        mutateLines((entries) => {
          const item = entries[idx];
          if (item && item.kind === 'item') item.checked = cb.checked;
        });
      });
    });

    container.querySelectorAll<HTMLInputElement>('[data-chk-edit]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.dataset.chkEdit);
        const entries = parseChecklistLines(block.itemsText);
        const entry = entries[idx];
        if (!entry) return;
        if (entry.kind === 'item' || entry.kind === 'section') {
          entry.text = inp.value;
          block.itemsText = serializeChecklistEntries(entries);
          touch(true);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-chk-up]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.chkUp);
        mutateLines((entries) => {
          if (idx > 0) {
            [entries[idx - 1], entries[idx]] = [entries[idx], entries[idx - 1]];
          }
        });
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-chk-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.chkDel);
        mutateLines((entries) => {
          entries.splice(idx, 1);
        });
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-qa-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.quickAddCategory = btn.dataset.qaCat!;
        renderEditor();
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-qa-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const label = btn.dataset.qaItem!;
        mutateLines((entries) => {
          entries.push({ kind: 'item', raw: label, text: label, checked: false });
        });
      });
    });
  } else if (block.type === 'label') {
    bindText('ed-ltext', 'text', true);
    bindText('ed-lsub', 'subtext');
    bindRange('ed-fontsize', 'fontSize', 'lbl-fontsize', (v) => `${v}px`);
    bindCheck('ed-rot', 'rotate90', true);
    bindCheck('ed-border', 'border');
    bindCheck('ed-inv', 'invert', true);
    bindCheck('ed-date', 'includeDate');
  } else if (block.type === 'qr') {
    bindText('ed-qrpay', 'payload', true);
    bindText('ed-ssid', 'wifiSsid', true);
    bindText('ed-pw', 'wifiPassword');
    bindText('ed-vn', 'vcardName', true);
    bindText('ed-vo', 'vcardOrg');
    bindText('ed-vp', 'vcardPhone');
    bindText('ed-ve', 'vcardEmail');
    bindText('ed-qrcap', 'caption', true);
    bindCheck('ed-hidden', 'wifiHidden');
    bindCheck('ed-side', 'sideBySide', true);
    bindCheck('ed-border', 'border');
    bindRange('ed-qrsize', 'qrSize', 'lbl-qrsize', (v) => `${v}px (~${Math.round(v / 7.87)} mm)`);
    const auth = container.querySelector<HTMLSelectElement>('#ed-auth');
    auth?.addEventListener('change', () => {
      block.wifiAuth = auth.value as QrBlock['wifiAuth'];
      touch(false);
    });
  } else if (block.type === 'barcode') {
    bindText('ed-bval', 'value', true);
    bindText('ed-blbl', 'label', true);
    bindRange('ed-bh', 'height', 'lbl-bh', (v) => `${v}px`);
    bindCheck('ed-btext', 'showText');
    bindCheck('ed-trim', 'trimWhitespace');
  } else if (block.type === 'calendar') {
    bindNumber('ed-caly', 'year', true);
    bindNumber('ed-calm', 'month', true);
    bindNumber('ed-cald', 'highlightDay');
    bindCheck('ed-mon', 'mondayStart');
    bindText('ed-caltitle', 'title', true);
    bindText('ed-agenda', 'agendaText');
    bindCheck('ed-calchk', 'showCheckboxes');
    bindCheck('ed-border', 'border');
  } else if (block.type === 'table') {
    bindText('ed-ttitle', 'title', true);
    bindText('ed-trows', 'rowsText', true);
    bindRange('ed-fontsize', 'fontSize', 'lbl-fontsize', (v) => `${v}px`);
    bindText('ed-tlabel', 'totalLabel');
    bindText('ed-tcur', 'currency');
    bindCheck('ed-tsum', 'showTotal', true);
    bindCheck('ed-zebra', 'zebra');
    bindCheck('ed-border', 'border');
  } else if (block.type === 'divider') {
    bindText('ed-dlabel', 'label', true);
    bindRange('ed-dh', 'heightMm', 'lbl-dh', (v) => `${v} mm`);
  } else if (block.type === 'sketch') {
    bindText('ed-stitle', 'title', true);
    bindCheck('ed-border', 'border');
    bindCheck('ed-trim', 'trimWhitespace');
    const canvas = container.querySelector<HTMLCanvasElement>('#sketch-canvas');
    if (canvas) bindSketchCanvas(canvas, block);
    document.getElementById('btn-sk-clear')?.addEventListener('click', () => {
      block.dataUrl = '';
      persistAndRefresh(true);
    });
    document.getElementById('btn-sk-undo')?.addEventListener('click', () => {
      const stack = sketchUndoMap.get(block.id);
      if (stack && stack.length > 0) {
        block.dataUrl = stack.pop()!;
        persistAndRefresh(true);
      }
    });
    const skh = container.querySelector<HTMLInputElement>('#ed-skh');
    const lbl = container.querySelector<HTMLElement>('#lbl-skh');
    skh?.addEventListener('change', () => {
      block.heightPx = Number(skh.value);
      if (lbl) lbl.textContent = `${Math.round(block.heightPx / 7.87)} mm`;
      persistAndRefresh(true);
    });
  } else if (block.type === 'image') {
    bindRange('ed-contrast', 'contrast', 'lbl-contrast', (v) => `${v}`);
    bindRange('ed-bright', 'brightness', 'lbl-bright', (v) => `${v}`);
    bindRange('ed-gamma', 'gamma', 'lbl-gamma', (v) => v.toFixed(2));
    bindRange('ed-maxh', 'maxHeightMm', 'lbl-maxh', (v) => `${v} mm`);
    bindCheck('ed-inv', 'invert');
    bindCheck('ed-trim', 'trimWhitespace');

    const loadFile = (file: File) => {
      if (!file.type.startsWith('image/')) {
        showToast('Please select an image file.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        block.filename = file.name;
        block.dataUrl = String(reader.result);
        persistAndRefresh(true);
        showToast(`Loaded ${file.name}`);
      };
      reader.readAsDataURL(file);
    };

    const fileInput = container.querySelector<HTMLInputElement>('#ed-file');
    fileInput?.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      if (f) loadFile(f);
    });

    const dz = container.querySelector<HTMLElement>('#img-dropzone');
    dz?.addEventListener('dragover', (e) => {
      e.preventDefault();
      dz.classList.add('drag');
    });
    dz?.addEventListener('dragleave', () => dz.classList.remove('drag'));
    dz?.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('drag');
      const f = e.dataTransfer?.files?.[0];
      if (f) loadFile(f);
    });
  }
}

function renderActionDock(): void {
  const dock = document.getElementById('action-dock');
  if (!dock) return;

  const isConnected =
    printer.status === 'connected' ||
    printer.status === 'printing' ||
    printer.status === 'paused';
  const isBusy =
    printer.status === 'printing' || printer.status === 'paused' || state.isSimulating;
  const copies = Math.max(1, state.settings.copies || 1);

  dock.innerHTML = `
    <div class="eco-row">
      <div class="preset-pills" role="group" aria-label="Thermal density preset">
        <button type="button" class="preset-pill ${state.settings.densityPreset === 'eco' ? 'active' : ''}" data-preset="eco">Eco Light</button>
        <button type="button" class="preset-pill ${state.settings.densityPreset === 'balanced' ? 'active' : ''}" data-preset="balanced">Balanced</button>
        <button type="button" class="preset-pill ${state.settings.densityPreset === 'dark' ? 'active' : ''}" data-preset="dark">Dark</button>
      </div>
      <div class="hw-buttons">
        <button type="button" class="btn btn-sm" id="btn-retract" title="Retract paper slightly to reclaim lead-in margin" ${!isConnected || isBusy ? 'disabled' : ''}>${icons.arrowUp(13)} Retract</button>
        <button type="button" class="btn btn-sm" id="btn-feed" title="Advance paper 6 mm" ${!isConnected || isBusy ? 'disabled' : ''}>${icons.arrowDown(13)} Feed</button>
        <button type="button" class="btn btn-sm" id="btn-export-png" title="Save 384px thermal strip PNG">${icons.download(13)} PNG</button>
      </div>
    </div>
    <div class="print-row">
      ${
        isBusy
          ? `<button type="button" class="btn btn-dark" id="btn-abort">${icons.x(15)} Stop</button>`
          : `<button type="button" class="btn btn-primary" id="btn-print" ${state.blocks.length === 0 ? 'disabled' : ''}>
              ${icons.printer(16)} ${isConnected ? `Print Strip${copies > 1 ? ` ×${copies}` : ''}` : 'Connect & Print'}
            </button>`
      }
      <select id="sel-copies" class="copies-select" aria-label="Number of copies" title="Print copies">
        ${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${copies === n ? 'selected' : ''}>${n}×</option>`).join('')}
      </select>
      <button type="button" class="btn" id="btn-dry-run" ${state.blocks.length === 0 || isBusy ? 'disabled' : ''}>${icons.play(14)} Dry Run</button>
    </div>
    <div class="progress-track"><div class="progress-fill" id="progress-fill" style="width:${Math.round(state.printProgress * 100)}%"></div></div>
    <div class="packet-summary" id="packet-summary"></div>
  `;

  dock.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => applyDensityPreset(btn.dataset.preset as DensityPreset));
  });
  document.getElementById('sel-copies')?.addEventListener('change', (e) => {
    state.settings.copies = Number((e.target as HTMLSelectElement).value);
    saveSettings(state.settings);
    renderActionDock();
    renderMetricsBar();
  });
  document.getElementById('btn-retract')?.addEventListener('click', () => {
    void printer.retract(24, state.settings);
  });
  document.getElementById('btn-feed')?.addEventListener('click', () => {
    void printer.feedStep(state.settings);
  });
  document.getElementById('btn-export-png')?.addEventListener('click', exportStripPng);
  document.getElementById('btn-dry-run')?.addEventListener('click', () => void runDryRun());
  document.getElementById('btn-print')?.addEventListener('click', () => void runRealPrint());
  document.getElementById('btn-abort')?.addEventListener('click', () => {
    state.isSimulating = false;
    printer.abortPrint();
    updateProgress(0);
    renderActionDock();
  });

  renderPacketSummary();
}

function updateProgress(fraction: number): void {
  state.printProgress = Math.max(0, Math.min(1, fraction));
  const bar = document.getElementById('progress-fill');
  if (bar) bar.style.width = `${Math.round(state.printProgress * 100)}%`;
  const scan = document.getElementById('scanline');
  if (scan) {
    if (state.printProgress > 0 && state.printProgress < 1) {
      scan.style.display = 'block';
      scan.style.top = `${Math.round(state.printProgress * 100)}%`;
    } else {
      scan.style.display = 'none';
    }
  }
}

function recordPrint(dryRun: boolean): void {
  if (!lastMetrics || !lastJob) return;
  const copies = Math.max(1, state.settings.copies || 1);
  const entry: PrintHistoryEntry = {
    id: makeId('job'),
    timestamp: new Date().toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
    summary: `${
      state.blocks.length === 1
        ? blockSummary(state.blocks[0]).title
        : `${state.blocks.length} items packed`
    }${copies > 1 ? ` ×${copies}` : ''}`,
    lengthMm: Math.round(lastMetrics.totalMm * copies),
    savedMm: Math.round(lastMetrics.savedMm * copies),
    bytes: lastJob.stats.totalBytes * copies,
    dryRun,
    blocks: cloneBlocks(state.blocks),
  };
  state.history.unshift(entry);
  if (state.history.length > 30) state.history.length = 30;
  saveHistory(state.history);

  if (!dryRun) {
    state.roll.usedMm += lastMetrics.totalMm * copies;
    state.roll.savedMm += lastMetrics.savedMm * copies;
    state.roll.printsCount += 1;
    state.roll.itemsPrinted += lastMetrics.itemCount * copies;
    saveRoll(state.roll);
    updateTopbarStatus();
  }
}

async function runDryRun(): Promise<void> {
  if (!lastJob || !lastMetrics || state.isSimulating) return;
  state.isSimulating = true;
  renderActionDock();

  const durationMs = Math.min(2400, Math.max(850, lastJob.stats.estimatedSeconds * 550));
  const start = performance.now();

  await new Promise<void>((resolve) => {
    const tick = (now: number) => {
      if (!state.isSimulating) {
        resolve();
        return;
      }
      const t = Math.min(1, (now - start) / durationMs);
      updateProgress(t);
      if (t < 1) {
        requestAnimationFrame(tick);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });

  if (state.isSimulating) {
    recordPrint(true);
    const copies = Math.max(1, state.settings.copies || 1);
    showToast(
      `Dry run done · ${(lastMetrics.totalMm * copies).toFixed(0)} mm, saved ${(lastMetrics.savedMm * copies).toFixed(0)} mm`,
    );
  }
  state.isSimulating = false;
  updateProgress(0);
  renderActionDock();
}

async function runRealPrint(): Promise<void> {
  if (!lastJob || !lastMetrics) return;
  const copies = Math.max(1, state.settings.copies || 1);
  const totalMm = lastMetrics.totalMm * copies;

  if (state.settings.confirmLongMm > 0 && totalMm > state.settings.confirmLongMm) {
    const ok = window.confirm(
      `This job is ${Math.round(totalMm)} mm long (above your ${state.settings.confirmLongMm} mm waste guard). Print anyway?`,
    );
    if (!ok) return;
  }

  if (printer.status === 'disconnected') {
    const connected = await printer.connect(state.settings.showAllDevices);
    if (!connected) {
      renderActionDock();
      return;
    }
  }

  const payloads = Array.from({ length: copies }, () => lastJob!.payload);
  const combined = copies > 1 ? concatBytes(payloads) : lastJob.payload;

  updateProgress(0.01);
  renderActionDock();
  const ok = await printer.sendPayload(
    combined,
    state.settings,
    (p) => updateProgress(p),
    copies > 1 ? `Print strip ×${copies}` : 'Print strip',
  );

  if (ok) {
    recordPrint(false);
    showToast(`Printed ${totalMm.toFixed(0)} mm · saved ${(lastMetrics.savedMm * copies).toFixed(0)} mm`);
  } else {
    showToast('Print did not complete — check Diagnostics.');
  }
  updateProgress(0);
  renderActionDock();
}

async function runTinyTestPrint(): Promise<void> {
  const testBlock = createNoteBlock({
    title: 'AW-68 OK',
    text: `200dpi · ${state.settings.lineEncoding.toUpperCase()} · lvl ${state.settings.blackening}`,
    fontSize: 18,
    lineHeight: 1.15,
    fontFamily: 'mono',
    showTimestamp: true,
    border: true,
  });
  const rendered = await renderBlockToMono(testBlock, true);
  const job = buildPrintJob({
    pixels: rendered.raster.pixels,
    width: rendered.raster.width,
    height: rendered.raster.height,
    variant: state.settings.protocolVariant,
    encoding: state.settings.lineEncoding,
    isText: true,
    blackening: state.settings.blackening,
    energy: state.settings.energy,
    speed: state.settings.speed,
    lsbFirst: state.settings.lsbFirst,
    preRetractDots: 0,
    postFeedSteps: state.settings.postFeedSteps,
    postFeedPadding: state.settings.postFeedPadding,
    chunkSize: state.settings.chunkSize,
    writeDelayMs: state.settings.writeDelayMs,
  });
  if (printer.status === 'disconnected') {
    const ok = await printer.connect(state.settings.showAllDevices);
    if (!ok) return;
  }
  const sent = await printer.sendPayload(job.payload, state.settings, undefined, 'Tiny test print');
  showToast(sent ? 'Sent compact test strip!' : 'Test print failed.');
}

function exportStripPng(): void {
  if (!lastPreviewCanvas) return;
  const link = document.createElement('a');
  link.download = `iprintit-strip-${Date.now()}.png`;
  link.href = lastPreviewCanvas.toDataURL('image/png');
  link.click();
  showToast('Exported 384px thermal strip PNG');
}

function exportJobBinary(): void {
  if (!lastJob) return;
  const blob = new Blob([lastJob.payload.slice().buffer as ArrayBuffer], {
    type: 'application/octet-stream',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `iprintit-aw68-${state.settings.protocolVariant}-${Date.now()}.bin`;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
  showToast(`Exported ${lastJob.stats.totalBytes} B packet stream`);
}

function persistAndRefresh(rerenderEditor = false): void {
  saveBlocks(state.blocks);
  renderQueue();
  if (rerenderEditor) renderEditor();
  renderActionDock();
  schedulePreviewRefresh(0);
}

function addBlock(type: BlockType): void {
  let block: PrintBlock;
  switch (type) {
    case 'note':
      block = createNoteBlock();
      break;
    case 'checklist':
      block = createChecklistBlock();
      break;
    case 'label':
      block = createLabelBlock();
      break;
    case 'qr':
      block = createQrBlock();
      break;
    case 'barcode':
      block = createBarcodeBlock();
      break;
    case 'image':
      block = createImageBlock();
      break;
    case 'calendar':
      block = createCalendarBlock();
      break;
    case 'table':
      block = createTableBlock();
      break;
    case 'divider':
      block = createDividerBlock();
      break;
    case 'sketch':
      block = createSketchBlock();
      break;
  }
  state.blocks.push(block);
  state.selectedId = block.id;
  state.showTemplates = false;
  persistAndRefresh(true);
}

function openDrawer(tab: AppState['drawerTab']): void {
  state.drawerOpen = true;
  state.drawerTab = tab;
  renderDrawer();
}

function closeDrawer(): void {
  state.drawerOpen = false;
  document.getElementById('drawer-backdrop')?.remove();
}

function renderDrawer(): void {
  document.getElementById('drawer-backdrop')?.remove();
  if (!state.drawerOpen) return;

  const backdrop = document.createElement('div');
  backdrop.id = 'drawer-backdrop';
  backdrop.className = 'backdrop';
  backdrop.innerHTML = `
    <div class="drawer" role="dialog" aria-modal="true" aria-label="Printer settings and diagnostics">
      <div class="drawer-head">
        <h2 class="drawer-title">Printer & Eco Controls</h2>
        <button type="button" class="btn btn-ghost btn-icon" id="btn-drawer-close" aria-label="Close">${icons.x()}</button>
      </div>
      <div class="drawer-tabs">
        <button type="button" class="drawer-tab ${state.drawerTab === 'settings' ? 'active' : ''}" data-dtab="settings">${icons.settings(13)} Tuning</button>
        <button type="button" class="drawer-tab ${state.drawerTab === 'roll' ? 'active' : ''}" data-dtab="roll">${icons.leaf(13)} Roll</button>
        <button type="button" class="drawer-tab ${state.drawerTab === 'history' ? 'active' : ''}" data-dtab="history">${icons.history(13)} History</button>
        <button type="button" class="drawer-tab ${state.drawerTab === 'gatt' ? 'active' : ''}" data-dtab="gatt">${icons.terminal(13)} GATT</button>
      </div>
      <div class="drawer-body" id="drawer-body"></div>
    </div>
  `;

  document.body.appendChild(backdrop);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeDrawer();
  });
  document.getElementById('btn-drawer-close')?.addEventListener('click', closeDrawer);
  backdrop.querySelectorAll<HTMLButtonElement>('[data-dtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerTab = btn.dataset.dtab as AppState['drawerTab'];
      renderDrawer();
    });
  });

  renderDrawerBody();
}

function renderDrawerBody(): void {
  const body = document.getElementById('drawer-body');
  if (!body) return;
  const s = state.settings;

  if (state.drawerTab === 'settings') {
    body.innerHTML = `
      <div class="setting-card">
        <div class="setting-card-title">Paper-Saving & Cut Controls</div>
        <div class="field">
          <span class="field-label">Quick tear-tail presets</span>
          <div class="seg-group">
            <button type="button" class="seg-btn ${s.postFeedSteps === 1 && s.postFeedPadding <= 4 ? 'active' : ''}" data-tail="tight">Tight (~7mm)</button>
            <button type="button" class="seg-btn ${s.postFeedSteps === 1 && s.postFeedPadding === 12 ? 'active' : ''}" data-tail="balanced">Balanced (~9mm)</button>
            <button type="button" class="seg-btn ${s.postFeedSteps === 2 ? 'active' : ''}" data-tail="easy">Easy Tear (~15mm)</button>
          </div>
        </div>
        <div class="field">
          <label for="st-gap">Gap between packed items <span class="field-value" id="sv-gap">${s.interItemGapMm.toFixed(1)} mm</span></label>
          <input id="st-gap" type="range" min="0" max="10" step="0.5" value="${s.interItemGapMm}" />
        </div>
        <div class="field">
          <span class="field-label">Cut line style</span>
          <div class="seg-group">
            ${(['dashed', 'hairline', 'none'] as const)
              .map(
                (style) => `<button type="button" class="seg-btn ${s.cutLineStyle === style ? 'active' : ''}" data-cut="${style}">${style}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-poststeps">Tail tear steps (6mm ea) <span class="field-value" id="sv-ps">${s.postFeedSteps}</span></label>
            <input id="st-poststeps" type="range" min="0" max="4" step="1" value="${s.postFeedSteps}" />
          </div>
          <div class="field">
            <label for="st-postpad">Fine tail feed <span class="field-value" id="sv-pp">${s.postFeedPadding}</span></label>
            <input id="st-postpad" type="range" min="0" max="80" step="4" value="${s.postFeedPadding}" />
          </div>
        </div>
        <div class="field">
          <label for="st-retract">Pre-print retract (0xA0) <span class="field-value" id="sv-ret">${s.preRetractDots} dots</span></label>
          <input id="st-retract" type="range" min="0" max="64" step="4" value="${s.preRetractDots}" />
        </div>
        <div class="field">
          <label for="st-guard">Long-strip warning guard <span class="field-value" id="sv-guard">${s.confirmLongMm} mm</span></label>
          <input id="st-guard" type="range" min="0" max="400" step="20" value="${s.confirmLongMm}" />
        </div>
        <label class="toggle"><input id="st-trim" type="checkbox" ${s.autoTrimGlobal ? 'checked' : ''} /> Auto-trim top/bottom blank rows</label>
      </div>

      <div class="setting-card">
        <div class="setting-card-title">AW-68 Thermal & Protocol (Tiny Print x5)</div>
        <div class="grid-2">
          <div class="field">
            <label for="st-blk">Blackening (0xA4) <span class="field-value" id="sv-blk">${s.blackening}/5</span></label>
            <input id="st-blk" type="range" min="1" max="5" step="1" value="${s.blackening}" />
          </div>
          <div class="field">
            <label for="st-eng">Energy (0xAF) <span class="field-value" id="sv-eng">${s.energy}</span></label>
            <input id="st-eng" type="range" min="0" max="15000" step="500" value="${s.energy}" />
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-spd">Feed speed <span class="field-value" id="sv-spd">${s.speed}</span></label>
            <input id="st-spd" type="range" min="6" max="50" step="2" value="${s.speed}" />
          </div>
          <div class="field">
            <label for="st-chunk">BLE chunk / delay</label>
            <select id="st-chunk" class="select">
              <option value="123:6" ${s.chunkSize === 123 && s.writeDelayMs === 6 ? 'selected' : ''}>123B / 6ms (x5 default)</option>
              <option value="63:8" ${s.chunkSize === 63 && s.writeDelayMs === 8 ? 'selected' : ''}>63B / 8ms (safe)</option>
              <option value="20:15" ${s.chunkSize === 20 && s.writeDelayMs === 15 ? 'selected' : ''}>20B / 15ms (legacy MTU)</option>
              <option value="180:4" ${s.chunkSize === 180 && s.writeDelayMs === 4 ? 'selected' : ''}>180B / 4ms (fast)</option>
            </select>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-proto">Packet prefix</label>
            <select id="st-proto" class="select">
              <option value="tiny" ${s.protocolVariant === 'tiny' ? 'selected' : ''}>51 78 (IprintIt / x5)</option>
              <option value="tiny-prefixed" ${s.protocolVariant === 'tiny-prefixed' ? 'selected' : ''}>12 51 78 (prefixed)</option>
            </select>
          </div>
          <div class="field">
            <label for="st-enc">Line encoding</label>
            <select id="st-enc" class="select">
              <option value="rle" ${s.lineEncoding === 'rle' ? 'selected' : ''}>RLE (0xBF, faster)</option>
              <option value="raw" ${s.lineEncoding === 'raw' ? 'selected' : ''}>Raw (0xA2, fallback)</option>
            </select>
          </div>
        </div>
        <div class="toggle-row">
          <label class="toggle"><input id="st-lsb" type="checkbox" ${s.lsbFirst ? 'checked' : ''} /> LSB-first bit order</label>
          <label class="toggle"><input id="st-all" type="checkbox" ${s.showAllDevices ? 'checked' : ''} /> Show all BLE devices</label>
        </div>
        <button type="button" class="btn btn-sm" id="btn-reset-settings">Reset to AW-68 defaults</button>
      </div>
    `;

    body.querySelectorAll<HTMLButtonElement>('[data-tail]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.tail;
        if (mode === 'tight') {
          state.settings.postFeedSteps = 1;
          state.settings.postFeedPadding = 4;
        } else if (mode === 'balanced') {
          state.settings.postFeedSteps = 1;
          state.settings.postFeedPadding = 12;
        } else {
          state.settings.postFeedSteps = 2;
          state.settings.postFeedPadding = 12;
        }
        saveSettings(state.settings);
        renderDrawerBody();
        schedulePreviewRefresh();
      });
    });

    const bindStRange = (
      id: string,
      prop: keyof PrinterSettings,
      lblId: string,
      fmt: (n: number) => string,
      markCustom = false,
    ) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      const lbl = document.getElementById(lblId);
      el?.addEventListener('input', () => {
        const v = Number(el.value);
        (state.settings as unknown as Record<string, unknown>)[prop] = v;
        if (markCustom) state.settings.densityPreset = 'custom';
        if (lbl) lbl.textContent = fmt(v);
        saveSettings(state.settings);
        renderActionDock();
        schedulePreviewRefresh();
      });
    };

    bindStRange('st-gap', 'interItemGapMm', 'sv-gap', (v) => `${v.toFixed(1)} mm`);
    bindStRange('st-poststeps', 'postFeedSteps', 'sv-ps', (v) => `${v}`);
    bindStRange('st-postpad', 'postFeedPadding', 'sv-pp', (v) => `${v}`);
    bindStRange('st-retract', 'preRetractDots', 'sv-ret', (v) => `${v} dots`);
    bindStRange('st-guard', 'confirmLongMm', 'sv-guard', (v) => `${v} mm`);
    bindStRange('st-blk', 'blackening', 'sv-blk', (v) => `${v}/5`, true);
    bindStRange('st-eng', 'energy', 'sv-eng', (v) => `${v}`, true);
    bindStRange('st-spd', 'speed', 'sv-spd', (v) => `${v}`, true);

    body.querySelectorAll<HTMLButtonElement>('[data-cut]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.cutLineStyle = btn.dataset.cut as PrinterSettings['cutLineStyle'];
        saveSettings(state.settings);
        renderDrawerBody();
        schedulePreviewRefresh();
      });
    });

    document.getElementById('st-trim')?.addEventListener('change', (e) => {
      state.settings.autoTrimGlobal = (e.target as HTMLInputElement).checked;
      saveSettings(state.settings);
      schedulePreviewRefresh();
    });
    document.getElementById('st-lsb')?.addEventListener('change', (e) => {
      state.settings.lsbFirst = (e.target as HTMLInputElement).checked;
      saveSettings(state.settings);
      schedulePreviewRefresh();
    });
    document.getElementById('st-all')?.addEventListener('change', (e) => {
      state.settings.showAllDevices = (e.target as HTMLInputElement).checked;
      saveSettings(state.settings);
    });
    document.getElementById('st-chunk')?.addEventListener('change', (e) => {
      const [c, d] = (e.target as HTMLSelectElement).value.split(':').map(Number);
      state.settings.chunkSize = c;
      state.settings.writeDelayMs = d;
      saveSettings(state.settings);
      schedulePreviewRefresh();
    });
    document.getElementById('st-proto')?.addEventListener('change', (e) => {
      state.settings.protocolVariant = (e.target as HTMLSelectElement)
        .value as PrinterSettings['protocolVariant'];
      saveSettings(state.settings);
      schedulePreviewRefresh();
    });
    document.getElementById('st-enc')?.addEventListener('change', (e) => {
      state.settings.lineEncoding = (e.target as HTMLSelectElement)
        .value as PrinterSettings['lineEncoding'];
      saveSettings(state.settings);
      schedulePreviewRefresh();
    });
    document.getElementById('btn-reset-settings')?.addEventListener('click', () => {
      state.settings = { ...DEFAULT_SETTINGS };
      saveSettings(state.settings);
      renderDrawerBody();
      renderActionDock();
      schedulePreviewRefresh();
      showToast('Restored AW-68 defaults');
    });
    return;
  }

  if (state.drawerTab === 'roll') {
    const remainMm = Math.max(0, state.roll.rollLengthMm - state.roll.usedMm);
    const pct =
      state.roll.rollLengthMm > 0
        ? Math.max(0, Math.min(100, (remainMm / state.roll.rollLengthMm) * 100))
        : 0;
    body.innerHTML = `
      <div class="setting-card">
        <div class="setting-card-title">Current Thermal Roll</div>
        <div class="grid-2">
          <div class="metric-cell" style="border:1px solid var(--border);border-radius:8px">
            <span class="metric-label">Remaining</span>
            <span class="metric-val">${formatMm(remainMm)}</span>
            <span class="metric-sub">${pct.toFixed(0)}% of ${formatMm(state.roll.rollLengthMm)}</span>
          </div>
          <div class="metric-cell" style="border:1px solid var(--border);border-radius:8px">
            <span class="metric-label">Lifetime Saved</span>
            <span class="metric-val eco">${formatMm(state.roll.savedMm)}</span>
            <span class="metric-sub">${state.roll.printsCount} jobs · ${state.roll.itemsPrinted} items</span>
          </div>
        </div>
        <div class="field">
          <label for="roll-size">Roll length (AW-68 manual = 6 m)</label>
          <select id="roll-size" class="select">
            <option value="3000" ${state.roll.rollLengthMm === 3000 ? 'selected' : ''}>3 m (mini roll)</option>
            <option value="5000" ${state.roll.rollLengthMm === 5000 ? 'selected' : ''}>5 m (sticker roll)</option>
            <option value="6000" ${state.roll.rollLengthMm === 6000 ? 'selected' : ''}>6 m (57×26 mm standard)</option>
            <option value="10000" ${state.roll.rollLengthMm === 10000 ? 'selected' : ''}>10 m (bulk roll)</option>
          </select>
        </div>
        <div class="grid-2">
          <button type="button" class="btn btn-sm" id="btn-new-roll">Loaded fresh roll</button>
          <button type="button" class="btn btn-sm" id="btn-reset-roll">Reset all stats</button>
        </div>
      </div>
      <div class="setting-card">
        <div class="setting-card-title">Backup & Sync (Offline JSON)</div>
        <p style="margin:0;font-size:12px;color:var(--ink-secondary)">
          Export or restore your settings, custom templates, roll balance, and print history between phone and desktop.
        </p>
        <div class="grid-2">
          <button type="button" class="btn btn-sm" id="btn-export-backup">${icons.download(13)} Export backup</button>
          <label class="btn btn-sm" style="margin:0;justify-content:center">
            ${icons.upload(13)} Import backup
            <input id="inp-import-backup" type="file" accept="application/json,.json" hidden />
          </label>
        </div>
      </div>
    `;

    document.getElementById('roll-size')?.addEventListener('change', (e) => {
      state.roll.rollLengthMm = Number((e.target as HTMLSelectElement).value);
      saveRoll(state.roll);
      updateTopbarStatus();
      renderDrawerBody();
    });
    document.getElementById('btn-new-roll')?.addEventListener('click', () => {
      state.roll.usedMm = 0;
      saveRoll(state.roll);
      updateTopbarStatus();
      renderDrawerBody();
      showToast('Roll meter reset to full!');
    });
    document.getElementById('btn-reset-roll')?.addEventListener('click', () => {
      state.roll = { ...DEFAULT_ROLL };
      saveRoll(state.roll);
      updateTopbarStatus();
      renderDrawerBody();
      showToast('Cleared roll stats');
    });
    document.getElementById('btn-export-backup')?.addEventListener('click', () => {
      const json = exportBackupJson({
        settings: state.settings,
        roll: state.roll,
        customTemplates: state.customTemplates,
        history: state.history,
      });
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.download = `iprintit-ecoprint-backup-${Date.now()}.json`;
      a.href = url;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported JSON backup');
    });
    document.getElementById('inp-import-backup')?.addEventListener('change', (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const bundle = parseBackupJson(String(reader.result));
          state.settings = bundle.settings;
          state.roll = bundle.roll;
          state.customTemplates = bundle.customTemplates;
          state.history = bundle.history;
          saveSettings(state.settings);
          saveRoll(state.roll);
          saveCustomTemplates(state.customTemplates);
          saveHistory(state.history);
          updateTopbarStatus();
          renderActionDock();
          renderDrawerBody();
          schedulePreviewRefresh();
          showToast('Backup restored!');
        } catch {
          showToast('Could not read backup JSON');
        }
      };
      reader.readAsText(file);
    });
    return;
  }

  if (state.drawerTab === 'history') {
    body.innerHTML =
      state.history.length === 0
        ? `<div class="queue-empty">No prints logged yet. Run a Dry Run or real print to save it for one-click reprints.</div>`
        : `
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span class="field-value">${state.history.length} saved jobs (local only)</span>
            <button type="button" class="btn btn-sm btn-ghost" id="btn-clear-hist">Clear</button>
          </div>
          ${state.history
            .map(
              (h) => `
              <div class="history-item">
                <div class="history-meta">
                  <div class="history-title">${esc(h.summary)} ${h.dryRun ? '<span class="field-value">(dry)</span>' : ''}</div>
                  <div class="history-sub">${esc(h.timestamp)} · ${h.lengthMm} mm · saved ${h.savedMm} mm</div>
                </div>
                <button type="button" class="btn btn-sm" data-reprint="${h.id}">Load</button>
              </div>
            `,
            )
            .join('')}
        `;

    document.getElementById('btn-clear-hist')?.addEventListener('click', () => {
      state.history = [];
      saveHistory(state.history);
      renderDrawerBody();
    });
    body.querySelectorAll<HTMLButtonElement>('[data-reprint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const entry = state.history.find((h) => h.id === btn.dataset.reprint);
        if (!entry) return;
        state.blocks = cloneBlocks(entry.blocks);
        state.selectedId = state.blocks[0]?.id ?? null;
        state.showTemplates = false;
        closeDrawer();
        persistAndRefresh(true);
        showToast('Loaded strip from history');
      });
    });
    return;
  }

  const gatt = printer.gattSummary;
  body.innerHTML = `
    <div class="setting-card">
      <div class="setting-card-title">Hardware Actions & Exports</div>
      <div class="grid-2">
        <button type="button" class="btn btn-sm" id="btn-test-strip">Tiny test print (18mm)</button>
        <button type="button" class="btn btn-sm" id="btn-query-state" ${!gatt ? 'disabled' : ''}>Query state (0xA3)</button>
        <button type="button" class="btn btn-sm" id="btn-export-bin" ${!lastJob ? 'disabled' : ''}>Export .bin stream</button>
        <button type="button" class="btn btn-sm" id="btn-disconnect" ${!gatt ? 'disabled' : ''}>Disconnect</button>
      </div>
    </div>
    <div class="setting-card">
      <div class="setting-card-title">Discovered GATT Profile</div>
      <div class="gatt-box">${
        gatt
          ? `Device: ${esc(gatt.deviceName)}\nActive: ${esc(gatt.serviceUuid.slice(4, 8))} -> ${esc(gatt.writeCharUuid.slice(4, 8))} (${gatt.writeMode})${gatt.notifyCharUuid ? `\nNotify: ${esc(gatt.notifyCharUuid.slice(4, 8))}` : '\nNotify: none'}\n\n${gatt.services
              .map(
                (svc) =>
                  `svc ${esc(svc.uuid.slice(0, 8))}…\n${svc.chars.map((c) => `  └ ${esc(c.uuid.slice(4, 8))} [${c.props.join(', ')}]`).join('\n')}`,
              )
              .join('\n')}`
          : 'Not connected. Click "Connect AW-68" to inspect live BLE services and characteristics.\n\nExpected AW-68 profile:\n  Model: IprintIt AW-68 (JL AC6956C)\n  App:   Tiny Print (profile x5)\n  Svc:   0xAE30 -> Write 0xAE01 / Notify 0xAE02\n  Frame: 51 78 CMD 00 LEN_LO LEN_HI DATA CRC8 FF'
      }</div>
    </div>
    <div class="setting-card">
      <div class="setting-card-title">Send Raw Hex Frame</div>
      <div style="display:flex;gap:6px">
        <input id="raw-hex-in" class="input" style="font-family:var(--font-mono);font-size:12px" type="text" value="5178a30001000000ff" />
        <button type="button" class="btn btn-sm" id="btn-send-hex" ${!gatt ? 'disabled' : ''}>Send</button>
      </div>
    </div>
    <div class="setting-card">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="setting-card-title">TX / RX Packet Log</span>
        <button type="button" class="btn btn-sm btn-ghost" id="btn-clear-log">Clear</button>
      </div>
      <div class="log-list">${
        printer.logs.length === 0
          ? '<div style="color:#71717A">No events yet.</div>'
          : printer.logs
              .map(
                (l) => `
                <div class="log-row">
                  <span class="log-dir ${l.dir}">${l.dir.toUpperCase()}</span>
                  <span style="color:#71717A">${l.time}</span> ${esc(l.message)}
                  ${l.hex ? `<span class="log-hex">${esc(l.hex)}</span>` : ''}
                </div>`,
              )
              .join('')
      }</div>
    </div>
  `;

  document.getElementById('btn-test-strip')?.addEventListener('click', () => void runTinyTestPrint());
  document.getElementById('btn-query-state')?.addEventListener('click', () => void printer.queryStatus(state.settings));
  document.getElementById('btn-export-bin')?.addEventListener('click', exportJobBinary);
  document.getElementById('btn-disconnect')?.addEventListener('click', () => {
    printer.disconnect();
    renderActionDock();
    renderDrawerBody();
  });
  document.getElementById('btn-clear-log')?.addEventListener('click', () => {
    printer.clearLogs();
    renderDrawerBody();
  });
  document.getElementById('btn-send-hex')?.addEventListener('click', () => {
    const val = (document.getElementById('raw-hex-in') as HTMLInputElement).value;
    void printer.sendRawHex(val, state.settings);
  });
}

function mountShell(): void {
  const webBtOk = isWebBluetoothSupported();
  root.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark">${icons.printer(16)}</div>
        <div>
          <h1 class="brand-title">IprintIt EcoPrint</h1>
          <div class="brand-sub">AW-68 · 57mm · 200dpi · offline BLE</div>
        </div>
      </div>
      <div class="topbar-actions">
        <div class="roll-pill" id="roll-pill" role="button" tabindex="0" title="View roll tracker">
          <div class="roll-bar"><div class="roll-bar-fill" id="roll-bar-fill"></div></div>
          <span id="roll-pill-text">6.00 m left</span>
        </div>
        <span class="saved-badge" id="saved-badge">${icons.leaf(13)} 0 mm saved</span>
        <button type="button" class="btn btn-dark" id="btn-connect">
          <span class="status-dot" id="status-dot"></span>
          <span id="connect-label">Connect AW-68</span>
        </button>
        <button type="button" class="btn btn-icon" id="btn-settings" aria-label="Settings and diagnostics" title="Settings & Diagnostics">${icons.settings(16)}</button>
      </div>
    </header>

    ${
      !webBtOk
        ? `<div class="compat-banner">
            <span><strong>Simulator mode:</strong> Web Bluetooth needs Chrome/Edge (Android, macOS, Windows, Linux) or Bluefy on iOS. Design, preview, and PNG/BIN export work everywhere.</span>
          </div>`
        : ''
    }

    <div class="mobile-tabs">
      <button type="button" class="mobile-tab ${state.mobileView === 'compose' ? 'active' : ''}" data-mview="compose">Compose</button>
      <button type="button" class="mobile-tab ${state.mobileView === 'preview' ? 'active' : ''}" data-mview="preview">Preview & Print</button>
    </div>

    <main class="workbench mobile-${state.mobileView}" id="workbench">
      <section class="panel compose-panel" aria-label="Block composer and queue">
        <div class="add-strip">
          <button type="button" class="add-chip" data-add="note">${icons.note()} Note</button>
          <button type="button" class="add-chip" data-add="checklist">${icons.check()} List</button>
          <button type="button" class="add-chip" data-add="label">${icons.tag()} Label</button>
          <button type="button" class="add-chip" data-add="qr">${icons.qr()} QR</button>
          <button type="button" class="add-chip" data-add="barcode">${icons.barcode()} Barcode</button>
          <button type="button" class="add-chip" data-add="calendar">${icons.calendar()} Calendar</button>
          <button type="button" class="add-chip" data-add="table">${icons.table()} Table</button>
          <button type="button" class="add-chip" data-add="sketch">${icons.sketch()} Sketch</button>
          <button type="button" class="add-chip" data-add="divider">${icons.divider()} Divider</button>
          <button type="button" class="add-chip" data-add="image">${icons.image()} Image</button>
          <button type="button" class="add-chip" id="btn-templates">${icons.layers()} Templates</button>
        </div>

        <div class="queue-section">
          <div class="section-head">
            <span class="section-label">Strip Queue · <span id="queue-count">0 items</span></span>
            <button type="button" class="btn btn-sm btn-ghost" id="btn-clear-queue">Clear all</button>
          </div>
          <div class="queue-list" id="queue-list"></div>
        </div>

        <div id="editor-area"></div>
      </section>

      <section class="panel preview-panel" aria-label="Live thermal roll preview">
        <div class="savings-bar" id="savings-bar"></div>
        <div class="stage" id="stage-content"></div>
        <div class="action-dock" id="action-dock"></div>
      </section>
    </main>
  `;

  document.getElementById('btn-connect')?.addEventListener('click', async () => {
    if (printer.status === 'connected') {
      openDrawer('gatt');
    } else {
      await printer.connect(state.settings.showAllDevices);
      renderActionDock();
    }
  });
  document.getElementById('btn-settings')?.addEventListener('click', () => openDrawer('settings'));
  document.getElementById('roll-pill')?.addEventListener('click', () => openDrawer('roll'));

  document.querySelectorAll<HTMLButtonElement>('[data-add]').forEach((btn) => {
    btn.addEventListener('click', () => addBlock(btn.dataset.add as BlockType));
  });
  document.getElementById('btn-templates')?.addEventListener('click', () => {
    state.showTemplates = !state.showTemplates;
    renderQueue();
    renderEditor();
  });
  document.getElementById('btn-clear-queue')?.addEventListener('click', () => {
    if (state.blocks.length === 0) return;
    state.blocks = [];
    state.selectedId = null;
    persistAndRefresh(true);
    showToast('Queue cleared');
  });

  document.getElementById('queue-list')?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const actionBtn = target.closest<HTMLButtonElement>('[data-act]');
    if (actionBtn) {
      e.stopPropagation();
      const id = actionBtn.dataset.id!;
      const idx = state.blocks.findIndex((b) => b.id === id);
      if (idx < 0) return;
      const act = actionBtn.dataset.act;
      if (act === 'up' && idx > 0) {
        [state.blocks[idx - 1], state.blocks[idx]] = [state.blocks[idx], state.blocks[idx - 1]];
      } else if (act === 'down' && idx < state.blocks.length - 1) {
        [state.blocks[idx], state.blocks[idx + 1]] = [state.blocks[idx + 1], state.blocks[idx]];
      } else if (act === 'dup') {
        const copy = { ...state.blocks[idx], id: makeId(state.blocks[idx].type) };
        state.blocks.splice(idx + 1, 0, copy);
        state.selectedId = copy.id;
      } else if (act === 'del') {
        state.blocks.splice(idx, 1);
        if (state.selectedId === id) {
          state.selectedId = state.blocks[Math.min(idx, state.blocks.length - 1)]?.id ?? null;
        }
      }
      persistAndRefresh(true);
      return;
    }

    const row = target.closest<HTMLElement>('[data-select-id]');
    if (row) {
      state.selectedId = row.dataset.selectId!;
      state.showTemplates = false;
      renderQueue();
      renderEditor();
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-mview]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mobileView = btn.dataset.mview as AppState['mobileView'];
      const wb = document.getElementById('workbench');
      wb?.classList.toggle('mobile-compose', state.mobileView === 'compose');
      wb?.classList.toggle('mobile-preview', state.mobileView === 'preview');
      document.querySelectorAll<HTMLButtonElement>('[data-mview]').forEach((b) => {
        b.classList.toggle('active', b.dataset.mview === state.mobileView);
      });
    });
  });

  updateTopbarStatus();
  renderQueue();
  renderEditor();
  renderActionDock();
  void refreshPreview();
}

mountShell();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // ignore SW registration failures on non-HTTPS previews
    });
  });
}
