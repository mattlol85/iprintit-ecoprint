export type ProtocolVariant = 'tiny' | 'tiny-prefixed';
export type LineEncoding = 'rle' | 'raw';
export type CutLineStyle = 'dashed' | 'hairline' | 'none';
export type DitherMethod = 'atkinson' | 'floyd' | 'bayer' | 'threshold';
export type BlockType = 'note' | 'checklist' | 'label' | 'qr' | 'barcode' | 'image';
export type DensityPreset = 'eco' | 'balanced' | 'dark' | 'custom';
export type PrintMode = 'auto' | 'text' | 'image';

export interface NoteBlock {
  id: string;
  type: 'note';
  title: string;
  text: string;
  fontSize: number;
  lineHeight: number;
  fontFamily: 'mono' | 'sans' | 'serif';
  align: 'left' | 'center';
  showTimestamp: boolean;
  border: boolean;
  trimWhitespace: boolean;
}

export interface ChecklistBlock {
  id: string;
  type: 'checklist';
  title: string;
  itemsText: string;
  columns: 1 | 2;
  fontSize: number;
  showDate: boolean;
  compact: boolean;
  trimWhitespace: boolean;
}

export interface LabelBlock {
  id: string;
  type: 'label';
  text: string;
  subtext: string;
  repeatUp: 1 | 2 | 3;
  rotate90: boolean;
  border: boolean;
  invert: boolean;
  fontSize: number;
  includeDate: boolean;
  trimWhitespace: boolean;
}

export type QrPreset = 'url' | 'wifi' | 'vcard';

export interface QrBlock {
  id: string;
  type: 'qr';
  preset: QrPreset;
  payload: string;
  wifiSsid: string;
  wifiPassword: string;
  wifiAuth: 'WPA' | 'WEP' | 'nopass';
  wifiHidden: boolean;
  vcardName: string;
  vcardPhone: string;
  vcardEmail: string;
  vcardOrg: string;
  caption: string;
  sideBySide: boolean;
  qrSize: number;
  border: boolean;
  trimWhitespace: boolean;
}

export interface BarcodeBlock {
  id: string;
  type: 'barcode';
  value: string;
  label: string;
  height: number;
  showText: boolean;
  repeatUp: 1 | 2;
  trimWhitespace: boolean;
}

export interface ImageBlock {
  id: string;
  type: 'image';
  filename: string;
  dataUrl: string;
  dither: DitherMethod;
  contrast: number;
  brightness: number;
  gamma: number;
  invert: boolean;
  maxHeightMm: number;
  trimWhitespace: boolean;
}

export type PrintBlock =
  | NoteBlock
  | ChecklistBlock
  | LabelBlock
  | QrBlock
  | BarcodeBlock
  | ImageBlock;

export interface PrinterSettings {
  protocolVariant: ProtocolVariant;
  lineEncoding: LineEncoding;
  densityPreset: DensityPreset;
  blackening: number; // 1..5
  energy: number; // 0..15000 (0 = omit 0xAF command)
  speed: number; // 1..60
  printMode: PrintMode;
  lsbFirst: boolean;
  chunkSize: number;
  writeDelayMs: number;
  preRetractDots: number; // 0..64 dots retracted before print to reclaim wasted lead-in
  postFeedSteps: number; // 0..4 (each 0xA1 step = 48 dots = 6.1 mm at 200dpi)
  postFeedPadding: number; // 0..120 (0xBD fine feed steps)
  interItemGapMm: number; // 0..10
  cutLineStyle: CutLineStyle;
  autoTrimGlobal: boolean;
  showAllDevices: boolean;
  confirmLongMm: number;
  singlePrintTearMm: number; // Estimated tear-bar overhead for baseline waste calculation
}

export interface RollState {
  rollLengthMm: number;
  usedMm: number;
  savedMm: number;
  printsCount: number;
  itemsPrinted: number;
}

export interface PrintHistoryEntry {
  id: string;
  timestamp: string;
  summary: string;
  lengthMm: number;
  savedMm: number;
  bytes: number;
  dryRun: boolean;
  blocks: PrintBlock[];
}

export interface BleLogEntry {
  id: number;
  time: string;
  dir: 'tx' | 'rx' | 'info' | 'warn' | 'err';
  message: string;
  hex?: string;
}

export interface GattSummary {
  deviceName: string;
  deviceId: string;
  serviceUuid: string;
  writeCharUuid: string;
  writeMode: 'withoutResponse' | 'withResponse';
  notifyCharUuid: string | null;
  services: Array<{
    uuid: string;
    chars: Array<{ uuid: string; props: string[] }>;
  }>;
}

export interface StripMetrics {
  widthPx: number;
  heightPx: number;
  contentMm: number;
  tailFeedMm: number;
  totalMm: number;
  baselineSingleMm: number;
  savedMm: number;
  savedPercent: number;
  blackInkRatio: number; // 0..1 pixel fill ratio
  itemCount: number;
  trimmedPx: number;
}

export interface JobStats {
  totalBytes: number;
  packetCount: number;
  rleRows: number;
  rawRows: number;
  uncompressedImageBytes: number;
  encodedImageBytes: number;
  compressionSavedPercent: number;
  estimatedSeconds: number;
}
