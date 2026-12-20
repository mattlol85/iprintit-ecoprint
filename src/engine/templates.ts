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
    style: 'square',
    showDate: true,
    compact: true,
    hideChecked: false,
    inputMode: 'interactive',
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

export function createCalendarBlock(overrides: Partial<CalendarBlock> = {}): CalendarBlock {
  const now = new Date();
  return {
    id: makeId('cal'),
    type: 'calendar',
    mode: 'month',
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    highlightDay: now.getDate(),
    mondayStart: true,
    title: 'TODAY',
    agendaText:
      '09:00 Morning focus\n11:00 Sync / calls\n13:00 Lunch break\n14:30 Deep work\n17:00 Wrap & plan',
    showCheckboxes: true,
    border: true,
    trimWhitespace: true,
    ...overrides,
  };
}

export function createTableBlock(overrides: Partial<TableBlock> = {}): TableBlock {
  return {
    id: makeId('tbl'),
    type: 'table',
    title: 'POUR OVER (1 CUP)',
    rowsText: 'Coffee | 15 g\nWater | 250 ml\nTemp | 94°C\nBloom | 45 g / 35s\nTotal | 2:45',
    fontSize: 16,
    showTotal: false,
    totalLabel: 'TOTAL',
    currency: '$',
    border: true,
    zebra: true,
    trimWhitespace: true,
    ...overrides,
  };
}

export function createDividerBlock(overrides: Partial<DividerBlock> = {}): DividerBlock {
  return {
    id: makeId('div'),
    type: 'divider',
    style: 'dashed',
    label: 'CUT',
    heightMm: 6,
    trimWhitespace: false,
    ...overrides,
  };
}

export function createSketchBlock(overrides: Partial<SketchBlock> = {}): SketchBlock {
  return {
    id: makeId('sk'),
    type: 'sketch',
    title: '',
    dataUrl: '',
    heightPx: 140,
    brushSize: 4,
    tool: 'pen',
    border: true,
    trimWhitespace: true,
    ...overrides,
  };
}

export interface EcoTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  savingsNote: string;
  build: () => PrintBlock[];
}

export const ECO_TEMPLATES: EcoTemplate[] = [
  {
    id: 'starter-pack',
    name: 'Eco Starter Strip',
    category: 'Mixed',
    description: '2-column grocery list, Wi-Fi QR card, and 2-up cable labels packed onto one cut.',
    savingsNote: 'Saves ~56% paper vs 3 separate prints',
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
    id: 'weekly-grocery',
    name: 'Weekly Grocery Run',
    category: 'Lists',
    description: 'Categorized 16-item 2-column shopping list with bold section headers.',
    savingsNote: 'Fits 16 items in ~34 mm',
    build: () => [
      createChecklistBlock({
        title: 'GROCERY RUN',
        itemsText:
          '# PRODUCE\nSpinach\nAvocados\nBananas\nCherry tomatoes\nGarlic\nLemons\n# DAIRY & BAKERY\nOat milk\nEggs (12)\nGreek yogurt\nSourdough\n# PANTRY & HOME\nCoffee beans\nOlive oil\nPasta\nBlack beans\nPaper towels\nDish soap',
        columns: 2,
        fontSize: 15,
        compact: true,
        showDate: true,
      }),
    ],
  },
  {
    id: 'travel-packing',
    name: 'Travel Packing List',
    category: 'Lists',
    description: 'Compact 16-item trip checklist split across Essentials, Tech, and Clothes.',
    savingsNote: '1 strip fits in a passport sleeve',
    build: () => [
      createChecklistBlock({
        title: 'TRIP CHECKLIST',
        itemsText:
          '# ESSENTIALS\nPassport / ID\nWallet / cards\nMedications\nWater bottle\n# TECH\nPhone charger\nPower bank\nHeadphones\nTravel adapter\n# CLOTHES & TOILETRIES\nShirts (×3)\nSocks (×4)\nUnderwear (×4)\nRain jacket\nToothbrush\nDeodorant\nSunscreen\nSunglasses',
        columns: 2,
        fontSize: 15,
        style: 'circle',
        compact: true,
        showDate: true,
      }),
    ],
  },
  {
    id: 'daily-desk-agenda',
    name: 'Daily Agenda + Month Grid',
    category: 'Planning',
    description: 'Mini calendar header, hourly time-block plan, and top-3 priority checklist.',
    savingsNote: 'Full desk planner strip in ~65 mm',
    build: () => [
      createCalendarBlock({
        mode: 'month',
        border: true,
      }),
      createCalendarBlock({
        mode: 'agenda',
        title: 'TIME BLOCKS',
        agendaText:
          '09:00 Plan & triage\n09:30 Deep work #1\n11:30 Messages / sync\n12:30 Lunch walk\n13:30 Deep work #2\n16:00 Errands & wrap',
        showCheckboxes: true,
        border: false,
      }),
      createChecklistBlock({
        title: 'TOP 3 TODAY',
        itemsText: 'Finish main deliverable\nClear inbox to zero\nPrep tomorrow list',
        columns: 1,
        style: 'number',
        fontSize: 16,
        compact: true,
        showDate: false,
      }),
    ],
  },
  {
    id: 'coffee-recipe',
    name: 'Pour-Over Recipe Card',
    category: 'Kitchen',
    description: 'Tape a crisp 2-column brew ratio table right inside a cabinet door.',
    savingsNote: 'Compact ~35 mm reference card',
    build: () => [
      createTableBlock({
        title: 'V60 POUR OVER (1 CUP)',
        rowsText:
          'Coffee | 15 g (med-fine)\nWater | 250 ml @ 94°C\n0:00 Bloom | 45 g (swirl)\n0:35 Pour 1 | to 150 g\n1:10 Pour 2 | to 250 g\nDrawdown | ~2:45',
        fontSize: 15,
        showTotal: false,
        border: true,
        zebra: true,
      }),
    ],
  },
  {
    id: 'expense-split',
    name: 'Expense / Split Receipt',
    category: 'Finance',
    description: 'Mini itemized table with automatic subtotal calculation.',
    savingsNote: 'Auto-sums numeric values offline',
    build: () => [
      createTableBlock({
        title: 'WEEKEND SPLIT',
        rowsText:
          'Groceries | 42.50\nGas refill | 38.20\nCoffee stop | 14.80\nParking | 9.00',
        fontSize: 17,
        showTotal: true,
        totalLabel: 'TOTAL',
        currency: '$',
        border: true,
        zebra: true,
      }),
    ],
  },
  {
    id: 'cable-flags',
    name: 'Cable Flags (3-Up)',
    category: 'Labels',
    description: 'Three narrow rotated wrap-around cable labels side-by-side on one tiny strip.',
    savingsNote: '6 cable flags in ~36 mm',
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
    category: 'Kitchen',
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
    category: 'QR & Tags',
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
    category: 'QR & Tags',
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
  {
    id: 'pocket-ruler',
    name: 'Pocket Ruler & Cut Guide',
    category: 'Utility',
    description: 'Print a handy calibrated 45 mm metric ruler strip + quick note.',
    savingsNote: 'True 200 dpi (7.87 px/mm)',
    build: () => [
      createDividerBlock({
        style: 'ruler',
        label: '0–45 MM',
        heightMm: 9,
      }),
      createNoteBlock({
        title: 'MINI MEASURE',
        text: '10 mm = 1 cm · 25.4 mm = 1 in\nHandy for screws, cables & drill bits.',
        fontSize: 16,
        lineHeight: 1.2,
        align: 'center',
        border: true,
      }),
    ],
  },
];

export function cloneBlocks(blocks: PrintBlock[]): PrintBlock[] {
  return blocks.map((b) => ({ ...b, id: makeId(b.type) }));
}
