/**
 * The PAC panel as a slide-over, for screens too narrow to show it beside the
 * worklist: from the bottom on a phone, from the right on a tablet.
 */
import React from 'react';
import { Patient } from '../../../types';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '../../../components/ui/Sheet';
import PacPanel from './PacPanel';

interface Props {
  patient: Patient | null;
  otText: string;
  side: 'bottom' | 'right';
  onClose: () => void;
  onUpdatePatient: (patient: Patient, opts?: { quiet?: boolean }) => void;
}

const PacSheet: React.FC<Props> = ({ patient, otText, side, onClose, onUpdatePatient }) => (
  <Sheet open={!!patient} onOpenChange={open => { if (!open) onClose(); }}>
    <SheetContent side={side} hideClose>
      {patient && (
        <PacPanel
          patient={patient}
          otText={otText}
          onUpdatePatient={onUpdatePatient}
          Title={SheetTitle}
          Description={SheetDescription}
          onClose={onClose}
        />
      )}
    </SheetContent>
  </Sheet>
);

export default PacSheet;
