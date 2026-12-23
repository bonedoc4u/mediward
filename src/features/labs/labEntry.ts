/** Checks on a typed lab result, shared by the lab sheet and the ward's quick entry. */
import { z } from 'zod';
import { todayYmd } from '../../../utils/dates';

/** The time now as HH:MM, for the sample time box. */
export function nowHm(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const labEntrySchema = z.object({
  // No clinical range here: limits per test need sign-off by the hospital.
  value: z.string().trim().min(1, 'Enter a value.')
    .transform(Number).refine(Number.isFinite, 'Enter a number.'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date of the test.')
    .refine(d => d <= todayYmd(), 'The date is in the future.'),
  time: z.string().regex(/^(\d{2}:\d{2})?$/, 'Enter the time as hours and minutes.'),
}).refine(e => !(e.date === todayYmd() && e.time > nowHm()), 'The sample time is in the future.');

export type LabEntryCheck =
  | { ok: true; value: number; date: string; sampleTime?: string }
  | { ok: false; message: string };

export function checkLabEntry(raw: { value: string; date: string; time: string }): LabEntryCheck {
  const parsed = labEntrySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0].message };
  const { value, date, time } = parsed.data;
  return { ok: true, value, date, ...(time ? { sampleTime: time } : {}) };
}
