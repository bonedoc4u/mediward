/**
 * Regression (iPhone Simulator, 11 Dec 2026): Safari on iPhone gives date and
 * time inputs a built-in minimum width that ignores width: 100%, so the Admit
 * form's "Date of Admission" box stuck out past the form.
 *
 * jsdom and Playwright's WebKit do not size date inputs like an iPhone, so the
 * layout itself was checked in the iPhone Simulator. This test keeps the rule
 * that fixes it from being removed or narrowed.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('index.css', 'utf8');

/** The declarations of every rule whose selector list includes `selector`. */
function declarationsFor(selector: string): string {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, sel]) => sel.replace(/\/\*[\s\S]*?\*\//g, '').split(',').map(s => s.trim()).includes(selector))
    .map(([, , body]) => body)
    .join(' ');
}

describe('date and time boxes may shrink to their column on iPhone', () => {
  for (const type of ['date', 'datetime-local', 'time', 'month']) {
    it(`input[type="${type}"] drops the native look and its minimum width`, () => {
      const d = declarationsFor(`input[type="${type}"]`).replace(/\s+/g, ' ');
      expect(d).toContain('-webkit-appearance: none');
      expect(d).toContain('min-width: 0');
      expect(d).toContain('max-width: 100%');
    });
  }
});
