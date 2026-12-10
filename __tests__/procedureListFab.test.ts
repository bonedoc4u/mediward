/**
 * Procedure list on a phone (iPhone check, 11 Dec 2026): the floating
 * "Pending (5)" button covered the OT tabs, and the page had no room at the
 * bottom for the last controls to scroll clear of it.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

describe('procedure list Pending button', () => {
  it('leaves room at the bottom of the page on phones', () => {
    expect(read('components/OTListManagement.tsx')).toMatch(/className="p-6 pb-28 lg:pb-6 /);
  });
  it('shrinks while scrolling, with the same rule as Add patient', () => {
    expect(read('components/otlist/PendingFab.tsx')).toContain('useFabCollapsed()');
    expect(read('src/features/ward/AddPatientFab.tsx')).toContain('useFabCollapsed()');
  });
  it('keeps its name and count when small', () => {
    expect(read('components/otlist/PendingFab.tsx')).toContain('aria-label={`Pending (${count})`}');
  });
});
