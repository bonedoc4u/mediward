import React, { useCallback, useState } from 'react';
import MoveBedSheet from '../../../components/patient/MoveBedSheet';
import { useConfig } from '../../../contexts/AppContext';
import type { Patient, Ward } from '../../../types';
import { wardOptionsForPatient } from '../../../utils/calculations';
import { useBedCheck } from './useBedCheck';

/**
 * Return to Ward and Readmit: the old bed may have been given away. If it is
 * taken the user picks another one here, and only then the patient returns.
 * Render `returnSheet` in the same component.
 */
export function useReturnToBed(onReturn: (patient: Patient, startedFrom: Patient) => void) {
  const { wards } = useConfig();
  const { check, checking, bedQuestion } = useBedCheck();
  const [choosing, setChoosing] = useState<Patient | null>(null);

  const returnToBed = useCallback((patient: Patient) => {
    void check(patient).then(ok => {
      if (ok) onReturn(patient, patient);
      else if (ok === false) setChoosing(patient);
    });
  }, [check, onReturn]);

  const returnSheet = (
    <>
      {bedQuestion}
      {choosing && (
        <MoveBedSheet
          patient={choosing}
          title={`Bed for ${choosing.name}`}
          confirmLabel="Return to ward"
          wardOptions={wardOptionsForPatient(wards, choosing.unit).map(w => w.name)}
          onSave={(bed: string, ward: Ward, startedFrom) => onReturn({ ...choosing, bed, ward }, startedFrom)}
          onClose={() => setChoosing(null)}
        />
      )}
    </>
  );
  return { returnToBed, checkingBed: checking, returnSheet };
}
