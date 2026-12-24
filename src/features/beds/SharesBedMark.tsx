import React from 'react';
import { BedDouble } from 'lucide-react';
import { usePatients } from '../../../contexts/AppContext';
import type { Patient } from '../../../types';
import { sharesBedWith } from './bed';

interface Props {
  patient: Patient;
  /** Also say who else is in the bed. */
  withNames?: boolean;
  className?: string;
}

/**
 * "Shares bed 12": two patients are recorded in one bed (audit F9). Stays until
 * one of them is moved. Knows only the patients this user can see.
 */
const SharesBedMark: React.FC<Props> = ({ patient, withNames, className = '' }) => {
  const { patients } = usePatients();
  const others = sharesBedWith(patient, patients);
  if (others.length === 0) return null;
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-px rounded border border-vital-warning-border bg-vital-warning-surface text-xs font-semibold text-vital-warning-fg ${className}`}>
      <BedDouble className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">
        Shares bed {patient.bed.trim()}{withNames && ` with ${others.map(p => p.name).join(', ')}`}
      </span>
    </span>
  );
};

export default SharesBedMark;
