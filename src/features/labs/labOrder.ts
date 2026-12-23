/**
 * labOrder.ts — the ONE rule for "which result is the latest".
 *
 * Every screen used to sort by date alone, so with two results of a test on
 * one day the patient page could show the older one while Lab Trends showed
 * the newer (audit F8). Use these helpers; never sort labs by date alone.
 *
 * Order: day of the test, then time of the sample, then time of entry. A
 * result without a sample time that was entered on the day of the test is
 * placed at its time of entry.
 */
import type { LabResult } from '../../../types';
import { formatDayMonth, localYmd } from '../../../utils/dates';

const enteredAt = (r: LabResult): number => {
  const ms = r.createdAt ? new Date(r.createdAt).getTime() : NaN;
  return Number.isNaN(ms) ? 0 : ms;
};

const timeOfDay = (r: LabResult): string => {
  if (r.sampleTime) return r.sampleTime;
  const entered = enteredAt(r);
  if (!entered) return '';
  const d = new Date(entered);
  if (localYmd(d) !== r.date) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** For sort(): oldest first. */
export function compareLabs(a: LabResult, b: LabResult): number {
  return (a.date ?? '').localeCompare(b.date ?? '')
    || timeOfDay(a).localeCompare(timeOfDay(b))
    || enteredAt(a) - enteredAt(b);
}

/** One test's results, oldest first. */
export function resultsOf(labs: LabResult[], type: string): LabResult[] {
  return labs.filter(r => r.type === type).sort(compareLabs);
}

/** The latest result of every test that has one, most recent first. */
export function latestPerTest(labs: LabResult[]): LabResult[] {
  const byType = new Map<string, LabResult>();
  [...labs].sort(compareLabs).forEach(r => byType.set(r.type, r));
  return [...byType.values()].sort((a, b) => compareLabs(b, a));
}

/** "23 Dec" or "23 Dec, 16:30". */
export const labWhen = (r: { date: string; sampleTime?: string }): string =>
  [formatDayMonth(r.date) || r.date, r.sampleTime].filter(Boolean).join(', ');
