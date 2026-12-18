/**
 * PAC (pre-anaesthetic check) rules shared by the PAC worklist and Round Mode.
 *
 * The "all clearances done → PAC Fit" rule used to be copied into both
 * PacManagement and RoundMode; it lives here once now.
 */
import { Patient, PacStatus, PacFlowData, PatientStatus } from '../../../types';
import { isPendingSurgicalCandidate } from '../../../utils/calculations';

/**
 * The patient after a PAC flowchart change, with the status worked out:
 *  - anaesthesia seen and every branch cleared → PAC Fit
 *  - anaesthesia seen, something not cleared, and it said Fit → back to Pending
 *  - otherwise the status is left alone (Review / Unfit are set by hand)
 */
export function applyPacFlowChange(patient: Patient, updated: PacFlowData): Patient {
  let pacStatus = patient.pacStatus;
  if (updated.seenByAnaesthesia) {
    const allDone = updated.branches.length > 0 && updated.branches.every(b => b.isDone);
    if (allDone) pacStatus = PacStatus.Fit;
    else if (pacStatus === PacStatus.Fit) pacStatus = PacStatus.Pending;
  }
  return { ...patient, pacFlow: updated, pacStatus };
}

/**
 * Has anaesthesia seen the patient? Yes if it was ticked, and also if the
 * status is Review, Unfit or Fit: only anaesthesia gives those.
 */
export const pacSeen = (patient: Patient): boolean =>
  !!patient.pacFlow?.seenByAnaesthesia || patient.pacStatus !== PacStatus.Pending;

/** What is still outstanding, in words, for the worklist line. */
export function pacOutstanding(patient: Patient): string[] {
  if (!pacSeen(patient)) return ['Not seen by anaesthesia yet'];
  return (patient.pacFlow?.branches ?? []).filter(b => !b.isDone).map(b => b.label);
}

/**
 * The patient with a new PAC status set by hand. Review and Unfit also tick
 * "Seen by anaesthesia", so the status and the tick cannot disagree.
 *
 * Fit with no clearances listed (fit at the first visit) is saved WITHOUT the
 * tick: the database rule validate_pac_flow() turns "seen, no clearances,
 * Fit" back into Pending. Nothing is lost, as Fit itself means seen (pacSeen).
 */
export function withPacStatus(patient: Patient, status: PacStatus): Patient {
  if (status === PacStatus.Fit && !patient.pacFlow?.branches.length) {
    return { ...patient, pacStatus: status, pacFlow: undefined };
  }
  if (status === PacStatus.Pending || patient.pacFlow?.seenByAnaesthesia) return { ...patient, pacStatus: status };
  return { ...patient, pacStatus: status, pacFlow: { branches: [], ...patient.pacFlow, seenByAnaesthesia: true } };
}

/** The surgery date this PAC is for: the planned one, else none yet. */
export const pacOtDate = (p: Patient): string | undefined => p.plannedDos || undefined;

/** Not fit, and the OT date is tomorrow or sooner (a past date counts too). */
export function isPacUrgent(p: Patient, tomorrow: string): boolean {
  const ot = pacOtDate(p);
  return p.pacStatus !== PacStatus.Fit && !!ot && ot <= tomorrow;
}

const STATUS_ORDER: Record<string, number> = {
  [PacStatus.Unfit]: 0,
  [PacStatus.Review]: 1,
  [PacStatus.Pending]: 2,
  [PacStatus.Fit]: 3,
};

/**
 * The PAC worklist: patients with a surgery still to come, PAC applicable,
 * not discharged. Soonest OT date first, then those with no date; within a
 * date, the least ready first, then bed. Fit patients are returned apart.
 */
export function pacWorklist(patients: Patient[]): { waiting: Patient[]; cleared: Patient[] } {
  const list = patients
    .filter(p => isPendingSurgicalCandidate(p) && p.patientStatus !== PatientStatus.Discharged)
    .sort((a, b) => {
      const da = pacOtDate(a) ?? '9999-99-99';
      const db = pacOtDate(b) ?? '9999-99-99';
      if (da !== db) return da < db ? -1 : 1;
      const sa = STATUS_ORDER[a.pacStatus] ?? 2;
      const sb = STATUS_ORDER[b.pacStatus] ?? 2;
      if (sa !== sb) return sa - sb;
      return a.bed.localeCompare(b.bed, undefined, { numeric: true });
    });
  return {
    waiting: list.filter(p => p.pacStatus !== PacStatus.Fit),
    cleared: list.filter(p => p.pacStatus === PacStatus.Fit),
  };
}
