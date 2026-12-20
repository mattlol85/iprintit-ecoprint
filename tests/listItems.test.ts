import { describe, expect, it } from 'vitest';
import {
  QUICK_ADD_CATEGORIES,
  parseChecklistLines,
  parseTableRows,
  removeCheckedEntries,
  serializeChecklistEntries,
} from '../src/engine/listItems';
import { exportBackupJson, parseBackupJson } from '../src/engine/storage';
import { DEFAULT_ROLL, DEFAULT_SETTINGS } from '../src/engine/storage';

describe('Checklist and table helpers', () => {
  it('parses sections, dividers, checked and unchecked items cleanly', () => {
    const raw = '# Produce\nSpinach\n[x] Coffee\n---\n[ ] Tape';
    const parsed = parseChecklistLines(raw);
    expect(parsed).toHaveLength(5);
    expect(parsed[0]).toMatchObject({ kind: 'section', text: 'Produce' });
    expect(parsed[1]).toMatchObject({ kind: 'item', text: 'Spinach', checked: false });
    expect(parsed[2]).toMatchObject({ kind: 'item', text: 'Coffee', checked: true });
    expect(parsed[3]).toMatchObject({ kind: 'divider' });
    expect(parsed[4]).toMatchObject({ kind: 'item', text: 'Tape', checked: false });

    const serialized = serializeChecklistEntries(parsed);
    expect(serialized).toBe('# Produce\nSpinach\n[x] Coffee\n---\nTape');
  });

  it('removes checked items while preserving sections and unchecked items', () => {
    const raw = '# List\n[x] Done\nKeep me\n[X] Also done';
    expect(removeCheckedEntries(raw)).toBe('# List\nKeep me');
  });

  it('parses table rows with pipe, tab, or colon separators and auto-sums numbers', () => {
    const parsed = parseTableRows('Groceries | $42.50\nGas: 38.20\nCoffee\t14.80');
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.total).toBeCloseTo(95.5, 2);
  });

  it('ships populated quick-add categories', () => {
    expect(QUICK_ADD_CATEGORIES.length).toBeGreaterThanOrEqual(4);
    expect(QUICK_ADD_CATEGORIES.every((c) => c.items.length >= 6)).toBe(true);
  });

  it('round-trips offline JSON backups safely', () => {
    const json = exportBackupJson({
      settings: { ...DEFAULT_SETTINGS, copies: 3 },
      roll: { ...DEFAULT_ROLL, savedMm: 240 },
      customTemplates: [],
      history: [],
    });
    const restored = parseBackupJson(json);
    expect(restored.settings.copies).toBe(3);
    expect(restored.roll.savedMm).toBe(240);
  });
});
