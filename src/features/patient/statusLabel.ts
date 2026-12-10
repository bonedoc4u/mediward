/**
 * What a patient's status chip says, or null for no chip.
 *
 * "Fit" is the default status of every stable patient. Shown as a green "Fit"
 * chip next to "PAC Fit" it read like a second fitness verdict (interface
 * review, 11 Dec 2026), and the ward card already hid it. Only a status that
 * asks for attention gets a chip. The stored value does not change.
 */
import { PatientStatus } from '../../../types';

export function patientStatusLabel(status: PatientStatus | string | undefined): string | null {
  switch (status) {
    case PatientStatus.Fit:
    case undefined:
    case '':
      return null;
    case PatientStatus.Review:
      return 'Needs review';
    case PatientStatus.DischargeReady:
      return 'Discharge ready';
    default:
      return String(status);
  }
}
