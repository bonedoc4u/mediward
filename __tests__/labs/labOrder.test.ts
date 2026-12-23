import { describe, it, expect } from 'vitest';
import { getLabTrend } from '../../utils/calculations';
import type { LabResult } from '../../types';

const hb = (value: number, extra: Partial<LabResult> = {}): LabResult => ({ id: String(value), date: '2026-12-23', type: 'Hb', value, ...extra });
const bothWays = (a: LabResult, b: LabResult) => [getLabTrend([a, b], 'Hb'), getLabTrend([b, a], 'Hb')];

/** Hb 11 in the morning, Hb 4 later the same day: 4 is the latest, whatever order the rows arrive in. */
describe('which of two same-day results is the latest', () => {
  it('the later sample time', () => {
    for (const t of bothWays(hb(11, { sampleTime: '08:00' }), hb(4, { sampleTime: '16:30' }))) {
      expect(t).toMatchObject({ latest: 4, previous: 11, trend: 'down' });
    }
  });
  it('without sample times, the one entered later', () => {
    for (const t of bothWays(hb(11, { createdAt: '2026-12-23T03:00:00Z' }), hb(4, { createdAt: '2026-12-23T03:00:00.5+00:00' }))) {
      expect(t.latest).toBe(4);
    }
  });
  it('the sample time wins over the order of entry', () => {
    for (const t of bothWays(
      hb(11, { sampleTime: '08:00', createdAt: '2026-12-23T12:00:00Z' }),
      hb(4, { sampleTime: '16:30', createdAt: '2026-12-23T11:30:00Z' }),
    )) expect(t.latest).toBe(4);
  });
  it('a later day always wins', () => {
    for (const t of bothWays(hb(4, { date: '2026-12-24', sampleTime: '06:00' }), hb(11, { sampleTime: '20:00' }))) {
      expect(t.latest).toBe(4);
    }
  });
});
