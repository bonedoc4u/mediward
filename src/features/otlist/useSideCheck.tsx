import React, { useState } from 'react';
import type { Patient } from '../../../types';
import type { OTPatient } from '../../../utils/otListTypes';
import SideCheckDialog from './SideCheckDialog';
import { checkSides, type SideCheck } from './side';

/** Every way to print or export an OT list goes through `beforePrint`. Render `sideQuestion`. */
export function useSideCheck(rows: readonly OTPatient[], patients: readonly Patient[]) {
  const [asked, setAsked] = useState<(SideCheck & { print: () => void }) | null>(null);

  const beforePrint = (print: () => void) => {
    const check = checkSides(rows, patients);
    if (check.missing.length > 0 || check.differing.length > 0) setAsked({ ...check, print });
    else print();
  };

  const sideQuestion = asked && (
    <SideCheckDialog
      missing={asked.missing} differing={asked.differing}
      onClose={() => setAsked(null)}
      onPrintAnyway={() => { setAsked(null); asked.print(); }}
    />
  );
  return { beforePrint, sideQuestion };
}
