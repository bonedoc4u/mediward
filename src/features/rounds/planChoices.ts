/**
 * Which plan buttons Round Mode offers. Surgical fixation vs conservative is
 * a decision made before an operation; for a patient already operated it is
 * settled, and offering it on POD 32 was confusing (interface review,
 * 11 Dec 2026). "Discharge ready" applies to everyone.
 */
export type PlanChoice = 'surgical_fixation' | 'conservative' | 'discharge_ready';

export function planChoices(patient: { dos?: string | null }): PlanChoice[] {
  return patient.dos
    ? ['discharge_ready']
    : ['surgical_fixation', 'conservative', 'discharge_ready'];
}
