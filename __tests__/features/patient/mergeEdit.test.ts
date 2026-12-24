/** Audit F3: how two people's changes to one record are told apart and combined. */
import { describe, it, expect } from 'vitest';
import { composeEdits, editBetween, unknownEdit, changedColumns, type Row } from '../../../src/features/patient/saving/patientEdit';
import { keepMine, mergeEdit } from '../../../src/features/patient/saving/mergeEdit';
import { same } from '../../../src/features/patient/saving/same';

const o = (id: string, isDone = false, task = `Order ${id}`) => ({ id, task, isDone, addedDate: '2026-12-24' });
const base: Row = {
  ip_no: 'T1', hospital_id: 'h', name: 'Fake', mobile: '9000000000', ward: 'A', bed: '4', unit: 'U1', diagnosis: 'Fracture',
  procedure: null, dos: null, planned_dos: null, prior_surgeries: [], management: 'surgical_fixation', pod: null,
  comorbidities: ['DM'], drug_allergies: [], no_known_allergies: false,
  pac_status: 'PAC Pending', pac_checklist: null, pac_flow: null, pre_op_checklist: null,
  patient_status: 'Fit', dod: null, discharge_summary: null, dama_summary: null, death_summary: null,
  todos: [o('1'), o('2')],
};
const edit = (change: Row, started: Row = base) => editBetween(started, { ...started, ...change }, started);
/** I change `mine`, a colleague saved `theirs` first. */
const both = (mine: Row, theirs: Row, from: Row = base) => mergeEdit(edit(mine, from), { ...from, ...theirs });
const done = (result: { write: Row }) => (result.write.todos as ReturnType<typeof o>[]).map(t => `${t.id}${t.isDone ? '✓' : ''}`);

describe('what counts as changed', () => {
  it('only the changed columns, with the ones they belong to', () => {
    expect(Object.keys(edit({ mobile: '9111111111' }))).toEqual(['mobile']);
    expect(changedColumns(edit({ bed: '5' }))).toEqual(['bed']);
    expect(Object.keys(edit({ bed: '5' })).sort()).toEqual(['bed', 'unit', 'ward']);
  });

  it('a form opened before a colleague saved does not undo what it never touched', () => {
    const listed = { ...base, drug_allergies: ['Penicillin'], bed: '9' };
    const form = { ...base, mobile: '9111111111' };           // still holds the old bed and allergies
    expect(Object.keys(editBetween(base, form, listed))).toEqual(['mobile']);
  });

  it('the day count is never a change', () => {
    expect(edit({ pod: 3 })).toEqual({});
  });

  it('the key order the database returns is not a difference', () => {
    expect(same({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBe(true);
    expect(same(undefined, null)).toBe(true);
    expect(same([1, 2], [2, 1])).toBe(false);
  });
});

describe('different things changed', () => {
  it("keeps the colleague's work: only my column is sent", () => {
    expect(both({ mobile: '9111111111' }, { bed: '9', drug_allergies: ['Penicillin'], discharge_summary: { a: 1 }, todos: [] }))
      .toEqual({ write: { mobile: '9111111111' }, clashes: [] });
  });

  it('sends nothing when the server already has my change (a save sent twice)', () => {
    expect(both({ mobile: '9111111111', todos: [o('1', true)] }, { mobile: '9111111111', todos: [o('1', true)] }))
      .toEqual({ write: {}, clashes: [] });
  });
});

describe('orders', () => {
  it("keeps both people's new orders (the audit's lost \"Withhold anticoagulant\")", () => {
    expect(done(both({ todos: [...base.todos as [], o('A')] }, { todos: [...base.todos as [], o('B')] }))).toEqual(['1', '2', 'B', 'A']);
  });
  it('keeps both ticks', () => {
    expect(done(both({ todos: [o('1', true), o('2')] }, { todos: [o('1'), o('2', true)] }))).toEqual(['1✓', '2✓']);
  });
  it('removes an order one person deleted', () => {
    expect(done(both({ todos: [o('1')] }, { todos: [o('1', true), o('2')] }))).toEqual(['1✓']);
    expect(done(both({ todos: [o('1', true), o('2')] }, { todos: [o('1')] }))).toEqual(['1✓']);
  });
  it('keeps an order that one deleted and the other changed', () => {
    expect(both({ todos: [o('1')] }, { todos: [o('1'), o('2', true)] }).write).toEqual({});   // the server keeps it, ticked
    expect(done(both({ todos: [o('1'), o('2', true)] }, { todos: [o('1')] }))).toEqual(['1', '2✓']);
  });
  it('handles very old orders that have no id', () => {
    const old = { id: '', task: 'Old', isDone: false }, other = { id: '', task: 'Older', isDone: false };
    const from = { ...base, todos: [old, other] };
    const { write } = both({ todos: [{ ...old, isDone: true }, other] }, { todos: [old, other, o('B')] }, from);
    expect(write.todos).toEqual([{ ...old, isDone: true }, other, o('B')]);
  });
});

describe('allergies and comorbidities', () => {
  it('combines two named allergies, whatever the letter case', () => {
    expect(both({ drug_allergies: ['Sulfa', 'penicillin'] }, { drug_allergies: ['Penicillin'] }).write)
      .toEqual({ drug_allergies: ['Penicillin', 'Sulfa'] });
  });
  it('removes only the allergy I removed', () => {
    const from = { ...base, drug_allergies: ['Penicillin'] };
    expect(both({ drug_allergies: [] }, { drug_allergies: ['Penicillin', 'Sulfa'] }, from).write).toEqual({ drug_allergies: ['Sulfa'] });
  });
  it.each([
    ['I say none, they name one', { no_known_allergies: true }, { drug_allergies: ['Penicillin'] }],
    ['I name one, they say none', { drug_allergies: ['Penicillin'] }, { no_known_allergies: true }],
  ])('asks: %s', (_, mine, theirs) => {
    expect(both(mine, theirs)).toEqual({ write: {}, clashes: ['allergies'] });
  });
  it('naming an allergy over my own earlier "none known" is not a clash', () => {
    const from = { ...base, no_known_allergies: true };
    expect(both({ drug_allergies: ['Penicillin'], no_known_allergies: false }, {}, from))
      .toEqual({ write: { drug_allergies: ['Penicillin'], no_known_allergies: false }, clashes: [] });
  });
  it('combines comorbidities', () => {
    expect(both({ comorbidities: ['DM', 'HTN'] }, { comorbidities: ['DM', 'CKD'] }).write).toEqual({ comorbidities: ['DM', 'CKD', 'HTN'] });
  });
});

describe('the same thing changed twice', () => {
  it.each([
    ['same field', { diagnosis: 'A' }, { diagnosis: 'B' }, ['diagnosis']],
    ['bed and ward', { bed: '5' }, { ward: 'B' }, ['bed']],
    ['procedure and date', { procedure: 'ORIF' }, { dos: '2026-12-24' }, ['surgery']],
    ['status and summary', { patient_status: 'Discharged', dod: '2026-12-24' }, { discharge_summary: { a: 1 } }, ['discharge']],
    ['PAC status and checklist', { pac_status: 'PAC Fit' }, { pac_flow: { branches: [] } }, ['pac']],
  ])('asks: %s', (_, mine, theirs, clashes) => {
    expect(both(mine, theirs)).toMatchObject({ clashes });
  });
  it('does not ask when both made the same change', () => {
    expect(both({ bed: '5' }, { bed: '5' })).toEqual({ write: {}, clashes: [] });
  });
  it('"keep mine" changes only what clashed, and asks again if they save once more', () => {
    const server = { ...base, ward: 'B', mobile: '9222222222' };
    const mine = keepMine(edit({ bed: '5' }), server, ['bed']);
    // my bed in their ward would be a place nobody chose
    expect(mergeEdit(mine, server)).toEqual({ write: { ward: 'A', bed: '5' }, clashes: [] });
    expect(mergeEdit(mine, { ...server, ward: 'C' }).clashes).toEqual(['bed']);
  });
  it('"keep mine" can replace a named allergy with "none known", once it was shown', () => {
    const server = { ...base, drug_allergies: ['Penicillin'] };
    const mine = keepMine(edit({ no_known_allergies: true }), server, ['allergies']);
    expect(mergeEdit(mine, server)).toEqual({ write: { drug_allergies: [], no_known_allergies: true }, clashes: [] });
  });
});

describe('two edits by one person before the first was sent', () => {
  it('add up, against the value the first one started from', () => {
    const first = edit({ diagnosis: 'A', todos: [...base.todos as [], o('A')] });
    const after = { ...base, diagnosis: 'A', todos: [...base.todos as [], o('A')] };
    const all = composeEdits(first, edit({ diagnosis: 'AB', todos: [o('1', true), o('2'), o('A')] }, after));
    expect(mergeEdit(all, base)).toEqual({ write: { diagnosis: 'AB', todos: [o('1', true), o('2'), o('A')] }, clashes: [] });
    expect(mergeEdit(all, { ...base, diagnosis: 'B' }).clashes).toEqual(['diagnosis']);
  });
  it("a colleague's order seen in between is kept, or deleted if I deleted it", () => {
    const first = edit({ todos: [...base.todos as [], o('A')] });
    const seen = { ...base, todos: [...base.todos as [], o('B')] };       // the list reloaded before mine was sent
    const kept = composeEdits(first, edit({ todos: [o('1', true), o('2'), o('B')] }, seen));
    expect(done(mergeEdit(kept, seen))).toEqual(['1✓', '2', 'B', 'A']);
    const deleted = composeEdits(first, edit({ todos: base.todos }, seen));
    expect(done(mergeEdit(deleted, seen))).toEqual(['1', '2', 'A']);
  });
});

describe('a save kept by an older version, which did not say what was changed', () => {
  const kept = unknownEdit({ ...base, mobile: '9111111111', todos: [o('1', true), o('A')] });
  it('is not a clash where nothing differs', () => {
    expect(mergeEdit(kept, { ...base, mobile: '9111111111' }).clashes).toEqual([]);
  });
  it('asks about every difference, and never drops or ticks an order by guessing', () => {
    const result = mergeEdit(kept, { ...base, bed: '9', todos: [o('1'), o('2')] });
    expect(result.clashes.sort()).toEqual(['bed', 'mobile']);
    expect(done(result)).toEqual(['1', '2', 'A']);
  });
  it('never removes an allergy', () => {
    expect(mergeEdit(kept, { ...base, mobile: '9111111111', drug_allergies: ['Penicillin'] }).write).not.toHaveProperty('drug_allergies');
  });
});
