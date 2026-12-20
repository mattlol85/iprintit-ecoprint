export type ParsedListEntry =
  | { kind: 'section'; raw: string; text: string }
  | { kind: 'divider'; raw: string }
  | { kind: 'item'; raw: string; text: string; checked: boolean };

/**
 * Parse checklist lines supporting:
 *   # SECTION   -> bold category header
 *   ---         -> horizontal rule
 *   [x] Item    -> checked item
 *   [ ] Item    -> unchecked item
 *   Item        -> unchecked item
 */
export function parseChecklistLines(itemsText: string): ParsedListEntry[] {
  const rawLines = itemsText.replace(/\r\n/g, '\n').split('\n');
  const entries: ParsedListEntry[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^-{3,}$/.test(trimmed)) {
      entries.push({ kind: 'divider', raw: trimmed });
      continue;
    }
    if (/^#+\s+/.test(trimmed)) {
      entries.push({
        kind: 'section',
        raw: trimmed,
        text: trimmed.replace(/^#+\s+/, '').trim(),
      });
      continue;
    }
    const checked = /^\[[xX]\]\s*/.test(trimmed);
    const text = trimmed.replace(/^\[[ xX]?\]\s*/, '').trim();
    if (text) {
      entries.push({ kind: 'item', raw: trimmed, text, checked });
    }
  }

  return entries;
}

export function serializeChecklistEntries(entries: ParsedListEntry[]): string {
  return entries
    .map((e) => {
      if (e.kind === 'divider') return '---';
      if (e.kind === 'section') return `# ${e.text}`;
      return e.checked ? `[x] ${e.text}` : e.text;
    })
    .join('\n');
}

export function removeCheckedEntries(itemsText: string): string {
  const kept = parseChecklistLines(itemsText).filter(
    (e) => !(e.kind === 'item' && e.checked),
  );
  return serializeChecklistEntries(kept);
}

export interface TableRow {
  key: string;
  value: string;
  numericValue: number | null;
}

export function parseTableRows(rowsText: string): { rows: TableRow[]; total: number } {
  const lines = rowsText.replace(/\r\n/g, '\n').split('\n');
  const rows: TableRow[] = [];
  let total = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    let sepIdx = line.indexOf('|');
    if (sepIdx === -1) sepIdx = line.indexOf('\t');
    if (sepIdx === -1) sepIdx = line.indexOf(':');
    const key = sepIdx >= 0 ? line.slice(0, sepIdx).trim() : line;
    const value = sepIdx >= 0 ? line.slice(sepIdx + 1).trim() : '';
    const cleaned = value.replace(/[^0-9.,-]/g, '').replace(/,/g, '');
    const parsedNum = cleaned !== '' && !Number.isNaN(Number(cleaned)) ? Number(cleaned) : null;
    if (parsedNum !== null) total += parsedNum;
    rows.push({ key, value, numericValue: parsedNum });
  }

  return { rows, total };
}

export interface QuickAddCategory {
  id: string;
  label: string;
  items: string[];
}

export const QUICK_ADD_CATEGORIES: QuickAddCategory[] = [
  {
    id: 'grocery',
    label: 'Grocery',
    items: [
      'Milk',
      'Eggs',
      'Sourdough',
      'Coffee beans',
      'Spinach',
      'Avocados',
      'Bananas',
      'Apples',
      'Greek yogurt',
      'Olive oil',
      'Pasta',
      'Garlic',
      'Onions',
      'Paper towels',
    ],
  },
  {
    id: 'errands',
    label: 'Errands',
    items: [
      'Drop off returns',
      'Pick up Rx',
      'Post office',
      'Buy AA batteries',
      'Parcel tape',
      'Refill gas',
      'Hardware store',
      'Call dentist',
      'Water plants',
      'Recycling run',
    ],
  },
  {
    id: 'travel',
    label: 'Packing',
    items: [
      'Passport / ID',
      'Phone charger',
      'Power bank',
      'Headphones',
      'Toothbrush',
      'Medications',
      'Socks (×4)',
      'Rain jacket',
      'Sunglasses',
      'Water bottle',
      'Travel adapter',
      'Snacks',
    ],
  },
  {
    id: 'home',
    label: 'Desk / Home',
    items: [
      'Clean printhead',
      'Label USB cables',
      'Back up drive',
      'Replace filter',
      'Check smoke alarm',
      'Charge devices',
      'Sort mail',
      'Pay bills',
    ],
  },
];
