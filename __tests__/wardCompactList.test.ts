/**
 * Ward list on a phone (interface review, 11 Dec 2026): count boxes at 0 took
 * the top of the first screen, and full cards meant a lot of scrolling.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { tilesShownOnPhone } from '../components/HandoverSummary';
import { loadCompactList, saveCompactList, estimatedRowHeight } from '../src/features/ward/wardDensity';

const tiles = [
  { key: 'surgeryToday' as const, count: 0 },
  { key: 'pod01' as const, count: 0 },
  { key: 'pending' as const, count: 2 },
  { key: 'overdueTodos' as const, count: 6 },
];

describe('tilesShownOnPhone', () => {
  it('hides the count boxes that are 0', () => {
    expect(tilesShownOnPhone(tiles)).toEqual(['pending', 'overdueTodos']);
  });
  it('keeps a box that is switched on as a filter, so it can be switched off', () => {
    expect(tilesShownOnPhone(tiles, new Set(['pod01'] as const))).toEqual(['pod01', 'pending', 'overdueTodos']);
  });
  it('shows none on a quiet day', () => {
    expect(tilesShownOnPhone(tiles.map(t => ({ ...t, count: 0 })))).toEqual([]);
  });
});

describe('compact list preference', () => {
  beforeEach(() => localStorage.clear());
  it('is off by default: full cards', () => {
    expect(loadCompactList()).toBe(false);
  });
  it('is remembered on the phone', () => {
    saveCompactList(true);
    expect(loadCompactList()).toBe(true);
    saveCompactList(false);
    expect(loadCompactList()).toBe(false);
  });
  it('guesses a much shorter row in compact mode', () => {
    expect(estimatedRowHeight('patient', true)).toBeLessThan(estimatedRowHeight('patient', false) / 2);
    expect(estimatedRowHeight('ward-header', true)).toBe(estimatedRowHeight('ward-header', false));
  });
});
