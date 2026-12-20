import type {
  CustomTemplate,
  PrintBlock,
  PrintHistoryEntry,
  PrinterSettings,
  RollState,
} from '../types';
import { ECO_TEMPLATES } from './templates';

const KEYS = {
  settings: 'iprintit_eco_settings_v1',
  roll: 'iprintit_eco_roll_v1',
  history: 'iprintit_eco_history_v1',
  blocks: 'iprintit_eco_blocks_v1',
  customTemplates: 'iprintit_eco_custom_templates_v1',
} as const;

export const DEFAULT_SETTINGS: PrinterSettings = {
  protocolVariant: 'tiny',
  lineEncoding: 'rle',
  densityPreset: 'balanced',
  blackening: 3,
  energy: 7500,
  speed: 22,
  printMode: 'auto',
  lsbFirst: true,
  chunkSize: 123, // Exact Tiny Print x5 profile default
  writeDelayMs: 6, // Exact Tiny Print x5 profile default
  preRetractDots: 0,
  postFeedSteps: 1, // Compact single tear step (~6 mm) instead of 2-3 wasteful steps
  postFeedPadding: 12,
  interItemGapMm: 2.0,
  cutLineStyle: 'dashed',
  autoTrimGlobal: true,
  showAllDevices: false,
  confirmLongMm: 180,
  singlePrintTearMm: 26, // Conservative baseline tear-bar feed per separate job
  copies: 1,
};

export const DEFAULT_ROLL: RollState = {
  rollLengthMm: 6000, // Standard 57x26mm AW-68 thermal roll (~6 m)
  usedMm: 0,
  savedMm: 0,
  printsCount: 0,
  itemsPrinted: 0,
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

export function loadSettings(): PrinterSettings {
  return safeRead<PrinterSettings>(KEYS.settings, DEFAULT_SETTINGS);
}

export function saveSettings(settings: PrinterSettings): void {
  try {
    localStorage.setItem(KEYS.settings, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function loadRoll(): RollState {
  return safeRead<RollState>(KEYS.roll, DEFAULT_ROLL);
}

export function saveRoll(roll: RollState): void {
  try {
    localStorage.setItem(KEYS.roll, JSON.stringify(roll));
  } catch {
    // ignore
  }
}

export function loadHistory(): PrintHistoryEntry[] {
  try {
    const raw = localStorage.getItem(KEYS.history);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHistory(history: PrintHistoryEntry[]): void {
  try {
    localStorage.setItem(KEYS.history, JSON.stringify(history.slice(0, 30)));
  } catch {
    // ignore
  }
}

export function loadCustomTemplates(): CustomTemplate[] {
  try {
    const raw = localStorage.getItem(KEYS.customTemplates);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomTemplates(templates: CustomTemplate[]): void {
  try {
    localStorage.setItem(KEYS.customTemplates, JSON.stringify(templates.slice(0, 30)));
  } catch {
    // ignore
  }
}

export function loadBlocks(): PrintBlock[] {
  try {
    const raw = localStorage.getItem(KEYS.blocks);
    if (!raw) return ECO_TEMPLATES[0].build();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // ignore
  }
  return ECO_TEMPLATES[0].build();
}

export function saveBlocks(blocks: PrintBlock[]): void {
  try {
    localStorage.setItem(KEYS.blocks, JSON.stringify(blocks));
  } catch {
    // ignore quota errors cleanly
  }
}

export interface BackupBundle {
  version: 1;
  exportedAt: string;
  settings: PrinterSettings;
  roll: RollState;
  customTemplates: CustomTemplate[];
  history: PrintHistoryEntry[];
}

export function exportBackupJson(data: Omit<BackupBundle, 'version' | 'exportedAt'>): string {
  const bundle: BackupBundle = {
    version: 1,
    exportedAt: new Date().toISOString(),
    ...data,
  };
  return JSON.stringify(bundle, null, 2);
}

export function parseBackupJson(raw: string): BackupBundle {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid backup file');
  return {
    version: 1,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
    roll: { ...DEFAULT_ROLL, ...(parsed.roll ?? {}) },
    customTemplates: Array.isArray(parsed.customTemplates) ? parsed.customTemplates : [],
    history: Array.isArray(parsed.history) ? parsed.history : [],
  };
}
