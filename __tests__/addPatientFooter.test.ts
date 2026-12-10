/**
 * Add / edit patient form on a phone (iPhone check, 11 Dec 2026): the button
 * row sat at the end of the scrolling form, so "Next" was half hidden below
 * the screen edge until the form was scrolled.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(path.resolve(__dirname, '../components/AddPatientModal.tsx'), 'utf8');

describe('add patient form buttons', () => {
  it('are pinned to the bottom of the dialog', () => {
    const footer = src.match(/data-testid="add-patient-footer" className="([^"]+)"/);
    expect(footer).not.toBeNull();
    expect(footer![1].split(' ')).toEqual(expect.arrayContaining(['sticky', 'bottom-0', 'bg-white']));
  });
  it('the dialog itself is the scroll area, so pinning works', () => {
    expect(src).toMatch(/data-modal="add-patient"\s+className="[^"]*\boverflow-y-auto\b/);
  });
});
