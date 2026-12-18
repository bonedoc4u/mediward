/**
 * PAC (pre-anaesthetic check) rules shared by the PAC worklist and Round Mode.
 *
 * The "all clearances done → PAC Fit" rule used to be copied into both
 * PacManagement and RoundMode; it lives here once now.
 */
import { Patient, PacStatus, PacFlowData, PatientStatus } from '../../../types';
import { isPendingSurgicalCandidate, pacStage } from '../../../utils/calculations';

const openItems = (p: Patient) => (p.pacFlow?.branches ?? []).filter(b => !b.isDone);

/**
 * The patient after the PAC advice changed, with the status worked out:
 *  - everything advised is cleared → PAC Fit
 *  - something still open → PAC Review (an old Unfit stays until changed)
 *  - the last advice removed → the status stays as it was
 */
export function applyPacFlowChange(patient: Patient, updated: PacFlowData): Patient {
  const stage = pacStage(patient);
  if (updated.branches.length === 0) return withPacStatus({ ...patient, pacFlow: updated }, stage);
  const pacStatus = updated.branches.every(b => b.isDone)
    ? PacStatus.Fit
    : stage === PacStatus.Unfit ? PacStatus.Unfit : PacStatus.Review;
  return { ...patient, pacStatus, pacFlow: { ...updated, seenByAnaesthesia: true } };
}

/** What is still outstanding, in words, for the worklist line. */
export function pacOutstanding(patient: Patient): string[] {
  if (pacStage(patient) === PacStatus.Pending) return ['Not seen by anaesthesia yet'];
  return openItems(patient).map(b => b.label);
}

/**
 * Why this status cannot be set by hand yet, in words; null when it can.
 * Each case contradicts the advice listed, and the database rule
 * validate_pac_flow() would change the status again without saying so.
 */
export function pacStatusBlock(patient: Patient, status: PacStatus): string | null {
  const total = patient.pacFlow?.branches.length ?? 0;
  if (total === 0) return null;
  const open = openItems(patient).map(b => b.label);
  if (status === PacStatus.Fit) {
    return open.length ? `Still open: ${open.join(', ')}. Mark it cleared or remove it first, then the patient is Fit.` : null;
  }
  if (status === PacStatus.Pending) return 'PAC has already advised on this patient. Remove the advice below first to go back to Pending.';
  return open.length ? null : 'Everything advised is cleared, which makes the patient Fit. Add new advice, or tap "Cleared" to reopen one.';
}

/**
 * The patient with a new PAC status set by hand. "Seen by anaesthesia" is
 * kept in step with it: Review means seen, Pending means not seen.
 *
 * Fit with no clearances listed (fit at the first visit) is saved WITHOUT the
 * tick: the database rule validate_pac_flow() turns "seen, no clearances,
 * Fit" back into Pending. Nothing is lost, as Fit itself means seen.
 */
export function withPacStatus(patient: Patient, status: PacStatus): Patient {
  const none = !patient.pacFlow?.branches.length;
  if (none && (status === PacStatus.Fit || status === PacStatus.Pending)) {
    return { ...patient, pacStatus: status, pacFlow: undefined };
  }
  return {
    ...patient,
    pacStatus: status,
    pacFlow: { branches: [], ...patient.pacFlow, seenByAnaesthesia: status !== PacStatus.Pending },
  };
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
  [PacStatus.Pending]: 1,
  [PacStatus.Review]: 2,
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
      const sa = STATUS_ORDER[pacStage(a)] ?? 1;
      const sb = STATUS_ORDER[pacStage(b)] ?? 1;
      if (sa !== sb) return sa - sb;
      return a.bed.localeCompare(b.bed, undefined, { numeric: true });
    });
  return {
    waiting: list.filter(p => p.pacStatus !== PacStatus.Fit),
    cleared: list.filter(p => p.pacStatus === PacStatus.Fit),
  };
}
