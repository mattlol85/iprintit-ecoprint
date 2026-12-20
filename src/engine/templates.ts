import type {
  BarcodeBlock,
  ChecklistBlock,
  ImageBlock,
  LabelBlock,
  NoteBlock,
  PrintBlock,
  QrBlock,
} from '../types';

let idCounter = 1;
export function makeId(prefix = 'blk'): string {
  return `${prefix}_${Date.now().toString(36)}_${(idCounter++).toString(36)}`;
}

export function createNoteBlock(overrides: Partial<NoteBlock> = {}): NoteBlock {
  return {
    id: makeId('note'),
    type: 'note',
    title: '',
    text: 'Quick note — zero wasted margins.',
    fontSize: 20,
    lineHeight: 1.18,
    fontFamily: 'mono',
    align: 'left',
    showTimestamp: false,
    border: false,
    trimWhitespace: true,
    ...overrides,
  };
}

export function createChecklistBlock(overrides: Partial<ChecklistBlock> = {}): ChecklistBlock {
  return {
    id: makeId('chk'),
    type: 'checklist',
    title: 'GROCERIES',
    itemsText: 'Oat milk\nCoffee beans\nSpinach\nSourdough\nEggs\nAvocados',
    columns: 2,
    fontSize: 17,
    showDate: true,
    compact: true,
    trimWhitespace: true,
    ...overrides,
  };
}

export function createLabelBlock(overrides: Partial<LabelBlock> = {}): LabelBlock {
  return {
    id: makeId('lbl'),
    type: 'label',
    text: 'USB-C 100W',
    subtext: 'DESK',
    repeatUp: 2,
    rotate90: false,
    border: true,
    invert: false,
    fontSize: 28,
    includeDate: false,
    trimWhitespace: true,
    ...overrides,
  };
}

export function createQrBlock(overrides: Partial<QrBlock> = {}): QrBlock {
  return {
    id: makeId('qr'),
    type: 'qr',
    preset: 'wifi',
    payload: 'https://github.com/mattlol85/iprintit-ecoprint',
    wifiSsid: 'HomeWiFi',
    wifiPassword: 'ChangeMe123',
    wifiAuth: 'WPA',
    wifiHidden: false,
    vcardName: 'Alex Mercer',
    vcardPhone: '+1 555-0100',
    vcardEmail: 'alex@example.com',
    vcardOrg: '',
    caption: '',
    sideBySide: true,
    qrSize: 152,
    border: true,
    trimWhitespace: true,
    ...overrides,
  };
}

export function createBarcodeBlock(overrides: Partial<BarcodeBlock> = {}): BarcodeBlock {
  return {
    id: makeId('bc'),
    type: 'barcode',
    value: 'BOX-042-CABLES',
    label: 'STORAGE BIN',
    height: 52,
    showText: true,
    repeatUp: 1,
    trimWhitespace: true,
    ...overrides,
  };
}

export function createImageBlock(overrides: Partial<ImageBlock> = {}): ImageBlock {
  return {
    id: makeId('img'),
    type: 'image',
    filename: '',
    dataUrl: '',
    dither: 'atkinson',
    contrast: 18,
    brightness: 6,
    gamma: 1.0,
    invert: false,
    maxHeightMm: 65,
    trimWhitespace: true,
    ...overrides,
  };
}

export interface EcoTemplate {
  id: string;
  name: string;
  description: string;
  savingsNote: string;
  build: () => PrintBlock[];
}

export const ECO_TEMPLATES: EcoTemplate[] = [
  {
    id: 'starter-pack',
    name: 'Eco Starter Strip',
    description: '2-column grocery list, Wi-Fi QR card, and 2-up cable labels packed onto one cut.',
    savingsNote: 'Saves ~55% paper vs 3 separate prints',
    build: () => [
      createChecklistBlock({
        title: 'TODAY',
        itemsText: 'Coffee beans\nOat milk\nAA batteries\nParcel tape\nApples\nPasta',
        columns: 2,
        compact: true,
        showDate: true,
      }),
      createQrBlock({
        preset: 'wifi',
        wifiSsid: 'Guest_WiFi',
        wifiPassword: 'welcome-home',
        sideBySide: true,
        qrSize: 144,
        border: true,
      }),
      createLabelBlock({
        text: 'HDMI 2.1',
        subtext: 'TV',
        repeatUp: 2,
        border: true,
        fontSize: 26,
      }),
    ],
  },
  {
    id: 'cable-flags',
    name: 'Cable Flags (3-Up)',
    description: 'Three narrow rotated wrap-around cable labels side-by-side on one tiny strip.',
    savingsNote: '3 labels in ~20 mm',
    build: () => [
      createLabelBlock({
        text: 'ROUTER',
        subtext: 'PWR',
        repeatUp: 3,
        rotate90: true,
        border: true,
        fontSize: 22,
      }),
      createLabelBlock({
        text: 'SWITCH',
        subtext: 'ETH1',
        repeatUp: 3,
        rotate90: true,
        border: true,
        fontSize: 22,
      }),
    ],
  },
  {
    id: 'pantry-jars',
    name: 'Pantry Expiry Tags',
    description: 'Date-stamped jar stickers packed 2-up for kitchen storage.',
    savingsNote: 'Cuts sticker length in half',
    build: () => [
      createLabelBlock({
        text: 'ROLLED OATS',
        subtext: 'OPENED',
        repeatUp: 2,
        includeDate: true,
        border: true,
        fontSize: 22,
      }),
      createLabelBlock({
        text: 'COFFEE BEANS',
        subtext: 'ROASTED',
        repeatUp: 2,
        includeDate: true,
        border: true,
        fontSize: 22,
      }),
    ],
  },
  {
    id: 'wifi-card',
    name: 'Guest Wi-Fi Card',
    description: 'Compact side-by-side scannable Wi-Fi QR code with readable SSID and password.',
    savingsNote: 'Only ~22 mm tall',
    build: () => [
      createQrBlock({
        preset: 'wifi',
        wifiSsid: 'HomeNetwork',
        wifiPassword: 'your-password',
        wifiAuth: 'WPA',
        sideBySide: true,
        qrSize: 152,
        border: true,
      }),
    ],
  },
  {
    id: 'storage-bins',
    name: 'Bin Barcode Tags',
    description: 'Code 128 inventory labels ready to tape onto garage or office storage boxes.',
    savingsNote: 'Crisp 1-bit pixel bars',
    build: () => [
      createBarcodeBlock({
        label: 'BIN A-01 · ADAPTERS',
        value: 'BIN-A01',
        height: 48,
        showText: true,
      }),
      createBarcodeBlock({
        label: 'BIN A-02 · BATTERIES',
        value: 'BIN-A02',
        height: 48,
        showText: true,
      }),
    ],
  },
];

export function cloneBlocks(blocks: PrintBlock[]): PrintBlock[] {
  return blocks.map((b) => ({ ...b, id: makeId(b.type) }));
}
