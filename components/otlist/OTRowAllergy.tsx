/** The allergy answer under a patient's name in the OT list, or a prompt to check when the row matches no record. */
import React from 'react';
import { CircleHelp } from 'lucide-react';
import { Patient } from '../../types';
import AllergyStatus from '../../src/features/patient/AllergyStatus';
import { OT_ALLERGY_UNKNOWN, otRowPatient } from '../../utils/otListAllergy';

const OTRowAllergy: React.FC<{ row: { ipNo: string; name: string }; patients: readonly Patient[] }> = ({ row, patients }) => {
  const patient = otRowPatient(row, patients);
  if (patient) return <AllergyStatus patient={patient} className="mt-1 text-xs" />;
  return (
    <span role="note" className="mt-1 flex items-start gap-1.5 text-xs font-semibold text-vital-warning-fg">
      <CircleHelp className="w-4 h-4 shrink-0" aria-hidden="true" />
      {OT_ALLERGY_UNKNOWN}
    </span>
  );
};

export default OTRowAllergy;
