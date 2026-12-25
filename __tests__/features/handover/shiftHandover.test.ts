/** Audit CLIN-306: the handover PDF left out patients outside its four groups, a Critical one too, and said "All patients cleared" while one was PAC Unfit. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Gender, PacStatus, PatientStatus, type Patient } from '../../../types';

const h = vi.hoisted(() => ({ printed: [] as { s: string; y: number; page: number }[], page: 1 }));
vi.mock('jspdf', () => ({
  jsPDF: function () {
    h.page = 1;
    let pages = 1;
    const doc: object = new Proxy({}, {
      get: (_t, key) => {
        if (key === 'internal') return { pageSize: { getWidth: () => 210, getHeight: () => 297 } };
        if (key === 'splitTextToSize') return (s: string) => s.match(/.{1,95}/g) ?? [''];
        if (key === 'getNumberOfPages') return () => pages;
        if (key === 'addPage') return () => { h.page = ++pages; return doc; };
        if (key === 'setPage') return (n: number) => { h.page = n; return doc; };
        if (key === 'text') return (s: string | string[], _x: number, y: number) => { [s].flat().forEach(line => h.printed.push({ s: line, y, page: h.page })); return doc; };
        return () => doc;
      },
    });
    return doc;
  },
}));
import { exportShiftHandoverPDF } from '../../../utils/shiftHandover';

const TODAY = '2026-12-23';
const patient = (over: Partial<Patient> = {}): Patient => ({
  ipNo: 'TEST-1', name: 'Patient A', mobile: '', age: 40, gender: Gender.Male, ward: 'Ward 1', bed: '1',
  diagnosis: 'Fake fracture', comorbidities: [], doa: '2026-12-01', pacStatus: PacStatus.Fit, noKnownAllergies: true,
  patientStatus: PatientStatus.Fit, dailyRounds: [], investigations: [], labResults: [], todos: [], ...over,
});
async function pdf(...patients: Patient[]): Promise<string> {
  await exportShiftHandoverPDF(patients, TODAY);
  return h.printed.map(p => p.s).join('\n');
}
beforeEach(() => { h.printed.length = 0; });

describe('who is listed', () => {
  it('a Critical patient with nothing pending, and before everybody else', async () => {
    const text = await pdf(patient({ name: 'Calm', ipNo: 'T1' }), patient({ name: 'Sick', ipNo: 'T2', bed: '9', patientStatus: PatientStatus.Critical, management: 'conservative' }));
    expect(text).toContain('Critical (1): Ward 1 / Bed 9');
    expect(text).toContain('1.  CRITICAL  ·  Ward 1 / Bed 9  ·  Sick');
    expect(text).toContain('2.  Ward 1 / Bed 1  ·  Calm');
  });

  it('those who went home for now apart, and nobody who is discharged', async () => {
    const text = await pdf(patient(), patient({ name: 'Home', ipNo: 'T2', patientStatus: PatientStatus.WentHome }), patient({ name: 'Gone', ipNo: 'T3', patientStatus: PatientStatus.Discharged }));
    expect(text).toContain('Patients listed: 2  (on the ward: 1, went home for now: 1)');
    expect(text.indexOf('Home  ·')).toBeGreaterThan(text.indexOf('Went home for now (1)'));
    expect(text).not.toContain('Gone');
  });

  it('all of 100, once each, on the page and clear of the footer', async () => {
    const many = Array.from({ length: 100 }, (_, i) => patient({ ipNo: `T${i}.`, bed: String(i), todos: [{ id: 'a', task: 'Check Hb', isDone: false }] }));
    await pdf(...many);
    const body = h.printed.filter(p => !p.s.startsWith('MediWard'));
    many.forEach(p => expect(body.filter(l => l.s.endsWith(`IP ${p.ipNo}`))).toHaveLength(1));
    expect(Math.max(...body.map(p => p.y))).toBeLessThanOrEqual(297 - 18);
    expect(h.printed.at(-1)!.s).toMatch(/Page (\d+) of \1$/);
  });

  it('a note longer than a page goes on to the next', async () => {
    await pdf(patient({ dailyRounds: [{ date: TODAY, note: '', todos: [], roundNote: 'long note '.repeat(900) }] }));
    const body = h.printed.filter(p => !p.s.startsWith('MediWard'));
    expect(Math.max(...body.map(p => p.y))).toBeLessThanOrEqual(297 - 18);
    expect(body.map(p => p.s).join('').match(/long note/g)).toHaveLength(900);
  });
});

describe('PAC', () => {
  it.each([PacStatus.Unfit, PacStatus.Review])('%s is said, and nothing is called cleared', async pacStatus => {
    const text = await pdf(patient({ pacStatus, plannedDos: '2026-12-24' }));
    expect(text).toContain('PAC Unfit or Review (1): Ward 1 / Bed 1');
    expect(text).toContain(`surgery planned 24 Dec  ·  ${pacStatus}`);
    expect(text).toContain('PAC pending (0): None pending');
    expect(text).not.toMatch(/cleared/i);
  });
  it('is not mentioned after the operation', async () => {
    const text = await pdf(patient({ pacStatus: PacStatus.Pending, dos: '2026-12-22', procedure: 'Fake plating' }));
    expect(text).toMatch(/Status: Fit {2}· {2}POD \d, operated 22 Dec: Fake plating\n/);
  });
});

describe('what is said about a patient', () => {
  it('open orders in words, and the latest written round note', async () => {
    const text = await pdf(patient({
      todos: [{ id: 'a', task: 'Repeat Hb', isDone: false }, { id: 'b', task: 'Old order', isDone: true }, { id: 'c', task: 'Remove drain', isDone: false }],
      dailyRounds: [
        { date: '2026-12-22', note: 'Fake fracture', todos: [], roundNote: 'Fever 101, dressing soaked', roundNoteBy: 'Dr Test' },
        { date: '2026-12-23', note: 'Fake fracture', todos: [] },
        { date: '2026-12-20', note: 'Fake fracture', todos: [], roundNote: 'Older note' },
      ],
    }));
    expect(text).toContain('Open orders (2): 1) Repeat Hb  2) Remove drain');
    expect(text).toContain('Latest round note, 22 Dec, Dr Test: Fever 101, dressing soaked');
    expect(text).not.toMatch(/Old order|Older note/);
  });

  it('text the PDF cannot print is pointed to, never garbled or dropped', async () => {
    const text = await pdf(patient({ todos: [{ id: 'a', task: 'മരുന്ന്', isDone: false }, { id: 'b', task: 'Hb ≥ 10', isDone: false }] }));
    expect(text).toContain('1) (another script or symbol: read it in the app)  2) Hb >= 10');
  });
});
