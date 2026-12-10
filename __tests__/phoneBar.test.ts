/**
 * Phone tab bar and Add-patient button (interface review, 11 Dec 2026):
 * six tabs wrapped their labels onto two lines, and the floating button
 * covered the card underneath while scrolling.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PHONE_TAB_IDS, PHONE_BAR_SLOTS } from '../src/features/nav/phoneTabs';
import { nextFabCollapsed, FAB_EXPANDED_ABOVE_PX } from '../src/features/ward/fabCollapse';

describe('phone tab bar', () => {
  it('has at most five slots, More included', () => {
    expect(PHONE_BAR_SLOTS).toBeLessThanOrEqual(5);
  });
  it('lays out exactly that many columns', () => {
    const app = fs.readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');
    expect(app).toContain(`grid-cols-${PHONE_BAR_SLOTS}`);
  });
  it('keeps Ward, Rounds and the procedure list; Pre-op moves to More', () => {
    expect(PHONE_TAB_IDS).toEqual(expect.arrayContaining(['dashboard', 'round-mode', 'otlist']));
    expect(PHONE_TAB_IDS).not.toContain('pac');
  });
});

describe('nextFabCollapsed', () => {
  const deep = FAB_EXPANDED_ABOVE_PX + 400;
  it('shrinks while scrolling down', () => {
    expect(nextFabCollapsed(deep, deep + 40, false)).toBe(true);
  });
  it('grows back when scrolling up', () => {
    expect(nextFabCollapsed(deep, deep - 40, true)).toBe(false);
  });
  it('is always full near the top', () => {
    expect(nextFabCollapsed(0, FAB_EXPANDED_ABOVE_PX - 1, true)).toBe(false);
  });
  it('ignores tiny jitter', () => {
    expect(nextFabCollapsed(deep, deep + 2, true)).toBe(true);
    expect(nextFabCollapsed(deep, deep - 2, false)).toBe(false);
  });
});
