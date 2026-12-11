/**
 * Pending list (iPhone check, 11 Dec 2026): the planned surgery date showed
 * as stored, "2026-11-13", among "13 Nov" dates everywhere else.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { formatDayMonth } from '../utils/dates';

const src = fs.readFileSync(path.resolve(__dirname, '../components/WardDashboard.tsx'), 'utf8');

describe('planned surgery date', () => {
  it('reads as "13 Nov"', () => {
    expect(formatDayMonth('2026-11-13')).toBe('13 Nov');
  });
  it('is never shown raw on the ward screens', () => {
    expect(src).not.toMatch(/\{(item\.)?patient\.plannedDos\}/);
    expect(src.match(/formatDayMonth\((item\.)?patient\.plannedDos\)/g)?.length).toBe(2);
  });
});
