/** Audit F3: the question shown when two people changed the same thing. */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import * as Dialog from '@radix-ui/react-dialog';
import { fireEvent, render, screen } from '@testing-library/react';
import ClashDialog from '../../../src/features/patient/clash/ClashDialog';
import ClashNotice from '../../../src/features/patient/clash/ClashNotice';
import type { Clash } from '../../../src/features/patient/clash/clashStore';
import { clashLines } from '../../../src/features/patient/clash/clashText';
import { editBetween, unknownEdit, type Row } from '../../../src/features/patient/saving/patientEdit';
import { mergeEdit } from '../../../src/features/patient/saving/mergeEdit';
import type { Patient } from '../../../types';

const base: Row = {
  ward: 'Ward A', bed: '4', unit: 'OR1', diagnosis: 'Fracture', drug_allergies: [], no_known_allergies: false,
  procedure: null, dos: null, planned_dos: null, prior_surgeries: [], management: 'surgical_fixation',
  pac_status: 'PAC Pending', pac_checklist: null, pac_flow: null, fractures: [], pre_op_checklist: null,
  patient_status: 'Fit', dod: null, discharge_summary: null, dama_summary: null, death_summary: null,
};
const clash = (mine: Row, theirs: Row, from = base): Clash => {
  const server = { ...from, ...theirs };
  const edit = editBetween(from, { ...from, ...mine }, from);
  return { id: 'c1', patient: { name: 'Fake Patient', ward: 'Ward A', bed: '4', ipNo: 'T1' } as Patient, edit, server, groups: mergeEdit(edit, server).clashes };
};
const lines = (c: Clash) => clashLines(c, c.groups[0]).map(l => `${l.label} | ${l.mine} | ${l.theirs}`);

describe('what the question says', () => {
  it.each<[string, Row, Row, string[]]>([
    ['allergies', { no_known_allergies: true }, { drug_allergies: ['Penicillin'] }, ['Drug allergies | No known drug allergies | Allergy: Penicillin']],
    ['bed: one place against another, never a mixture', { bed: '5' }, { ward: 'ICU' }, ['Ward | Ward A | ICU', 'Bed | 5 | 4']],
    ['dates in words', { dos: '2026-12-24' }, { procedure: 'ORIF' }, ['Procedure | ORIF | ORIF', 'Surgery date | 24/12/2026 | Not recorded']],
    ['a colleague\'s summary that both answers keep', { patient_status: 'Discharged' }, { discharge_summary: { woundCare: 'Dry', restrictions: '' } },
      ['Status | Discharged | Fit', 'Discharge summary: Wound care | Dry | Dry']],
    ['PAC steps one by one', { pac_flow: { branches: [{ id: 'x', label: 'Medicine', isDone: true, items: [] }] } },
      { pac_flow: { branches: [{ id: 'x', label: 'Medicine', isDone: false, items: [{ id: 'y', label: 'ECG', isDone: true }] }] } },
      ['PAC steps: Medicine | Done | Not done', 'PAC steps: Medicine: ECG | Not recorded | Done']],
    ['fractures', { fractures: [{ id: '1', region: 'clavicle', side: 'left', classifications: [] }] },
      { fractures: [{ id: '1', region: 'clavicle', side: 'right', classifications: [{ system: 'Allman', grade: 'I' }] }] },
      ['Fractures: Clavicle, side | left | right', 'Fractures: Clavicle: Allman | Not recorded | I']],
  ])('%s', (_, mine, theirs, expected) => {
    expect(lines(clash(mine, theirs))).toEqual(expected);
  });

  it('a save from an older version of the app: only what differs', () => {
    const server = { ...base, diagnosis: 'Other' };
    const edit = unknownEdit(base);
    expect(clashLines({ ...clash({}, {}), edit, server }, 'diagnosis')).toEqual([{ label: 'Diagnosis', mine: 'Fracture', theirs: 'Other' }]);
  });
});

describe('ClashDialog', () => {
  const two = () => clash({ diagnosis: 'Mine', bed: '5' }, { diagnosis: 'Theirs', bed: '6' });
  const show = () => {
    const onSave = vi.fn(), onLater = vi.fn();
    render(<div id="app"><ClashDialog clash={two()} onSave={onSave} onLater={onLater} /></div>);
    return { onSave, onLater };
  };

  it('picks nothing by itself and saves only when each is answered', () => {
    const { onSave } = show();
    expect(screen.getAllByRole('radio').every(r => !(r as HTMLInputElement).checked)).toBe(true);
    const save = screen.getByRole('button', { name: /choose for each/i });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Diagnosis: Your change' }));
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Bed: Already saved by someone else' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({ diagnosis: 'mine', bed: 'theirs' });
  });

  it.each([
    ['tapping outside', async () => {
      await new Promise(r => setTimeout(r, 0));       // the dialog starts listening on the next tick
      const outside = screen.getByTestId('clash-backdrop');
      fireEvent.pointerDown(outside); fireEvent.click(outside);
    }],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['"Decide later"', () => fireEvent.click(screen.getByRole('button', { name: /decide later/i }))],
  ])('%s decides nothing', async (_, close) => {
    const { onSave, onLater } = show();
    await close();
    expect(onLater).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });

  // Found in the browser test: over an open sheet, taps went to the sheet.
  it('takes the taps when a sheet is open underneath, and leaves that sheet open', () => {
    const onClose = vi.fn(), onSave = vi.fn();
    const page = (question: boolean) => (
      <>
        <Dialog.Root open onOpenChange={onClose}><Dialog.Portal><Dialog.Content aria-describedby={undefined}><Dialog.Title>Sheet</Dialog.Title></Dialog.Content></Dialog.Portal></Dialog.Root>
        {question && <ClashDialog clash={two()} onSave={onSave} onLater={vi.fn()} />}
      </>
    );
    const { rerender } = render(page(false));
    rerender(page(true));
    const box = screen.getByRole('dialog', { name: /which is right/i });
    expect(box.closest('#app')).toBeNull();
    expect(box).toHaveStyle({ pointerEvents: 'auto' });
    fireEvent.pointerDown(box); fireEvent.click(box);
    expect(onClose).not.toHaveBeenCalled();
  });
});

it('ClashNotice says it is not saved and opens the question', () => {
  const onOpen = vi.fn();
  render(<ClashNotice waiting={[clash({ bed: '5' }, { bed: '6' })]} onOpen={onOpen} />);
  expect(screen.getByRole('region', { name: 'Not saved yet: Fake Patient' })).toHaveTextContent(/also changed: bed/);
  fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
  expect(onOpen).toHaveBeenCalledWith('c1');
});
