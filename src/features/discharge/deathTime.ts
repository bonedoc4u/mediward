/** The time of death on the death summary. It is typed, never suggested: its day is also stored as the discharge date. */
import { nowLocalMinute } from '../../../utils/dates';

/** Why this time cannot be saved, or null. `value` is what a date-and-time box holds: YYYY-MM-DDTHH:mm. */
export function deathTimeError(value: string, admitted: string | undefined, now = nowLocalMinute()): string | null {
  if (!value) return 'Enter the date and time of death.';
  if (value.slice(0, 16) > now) return 'The time of death is in the future. Please check it.';
  if (admitted && value.slice(0, 10) < admitted.slice(0, 10)) {
    return 'The time of death is before the date of admission. Please check it.';
  }
  return null;
}

/** "23 Dec 2026, 2:00 am" */
export const readableTime = (value: string): string =>
  new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
