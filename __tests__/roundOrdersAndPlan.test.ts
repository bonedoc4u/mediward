/**
 * Round Mode orders and plan (interface review, 11 Dec 2026): finished orders
 * crowded the list under "0 pending", and an operated patient on POD 32 was
 * still offered "Surgical Fixation / Conservative".
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { planChoices } from '../src/features/rounds/planChoices';
import { doneFoldLabel } from '../src/features/patient/DoneFold';

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

describe('planChoices', () => {
  it('offers fixation vs conservative before the operation', () => {
    expect(planChoices({ dos: undefined })).toEqual(['surgical_fixation', 'conservative', 'discharge_ready']);
  });
  it('offers only "discharge ready" once operated', () => {
    expect(planChoices({ dos: '2026-11-10' })).toEqual(['discharge_ready']);
  });
});

describe('finished orders', () => {
  it('fold into one plain line', () => {
    expect(doneFoldLabel(3)).toBe('3 done');
  });
  it('are folded on both screens that list orders', () => {
    expect(read('components/RoundMode.tsx')).toMatch(/<DoneFold key=\{patient\.ipNo\} count=\{doneTodos\.length\}>/);
    expect(read('src/features/patient/OrdersCard.tsx')).toMatch(/<DoneFold count=\{done\.length\}>/);
  });
});
