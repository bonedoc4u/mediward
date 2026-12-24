import React from 'react';
import { TriangleAlert } from 'lucide-react';
import BottomSheetPicker from '../../../components/ui/BottomSheetPicker';
import type { Patient } from '../../../types';
import type { OTPatient } from '../../../utils/otListTypes';
import { OT_SIDES, chosenSide, sideDisagreements, suggestedSide } from './side';

const OPTIONS = OT_SIDES.map(s => ({ value: s, label: s, description: s === 'Not applicable' ? 'For example, spine' : undefined }));

interface Props {
  row: OTPatient;
  patients: readonly Patient[];
  onChoose: (side: string) => void;
}

/** The side of operation on an OT list row (audit F10). */
const SideCell: React.FC<Props> = ({ row, patients, onChoose }) => {
  const chosen = chosenSide(row);
  const suggestion = chosen ? null : suggestedSide(row, patients);
  return (
    <div className="space-y-1">
      <BottomSheetPicker
        title={`Side of operation${row.name ? `: ${row.name}` : ''}`}
        value={chosen ?? ''}
        placeholder="Choose side"
        options={OPTIONS}
        onChange={onChoose}
        triggerClassName={`w-full min-h-[44px] flex items-center justify-between gap-1 px-2 rounded-control border text-sm font-bold text-left ${
          chosen ? 'border-line text-ink' : 'border-vital-warning-border bg-vital-warning-surface text-vital-warning-fg [&>span]:text-vital-warning-fg'
        }`}
      />
      {suggestion && (
        <button
          type="button"
          onClick={() => onChoose(suggestion)}
          className="w-full min-h-[44px] px-2 rounded-control border border-line text-xs text-left text-ink hover:bg-surface-sunken"
        >
          Fracture record: {suggestion} · <span className="font-bold text-accent-fg">Use</span>
        </button>
      )}
      {sideDisagreements(row, patients).map(text => (
        <p key={text} role="note" className="flex items-start gap-1 text-xs font-semibold text-vital-warning-fg">
          <TriangleAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
          {text}
        </p>
      ))}
    </div>
  );
};

export default SideCell;
