/**
 * Regression (iPhone check, 11 Dec 2026): a round note saved while the server
 * could not be reached showed "Kept on this phone". When the phone later sent
 * it in the background, the label never changed — the doctor was told the
 * note was still on the phone after the server had it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useRoundNote } from '../../../src/features/rounds/useRoundNote';
import { loadDraft } from '../../../src/features/rounds/roundNotes';
import {
  enqueue, getQueue, dequeue, moveToDeadLetter, clearMainQueue, clearDeadLetterQueue,
} from '../../../services/syncQueue';
import type { Patient } from '../../../types';

const TODAY = '2026-12-11';
const IP = 'TEST-0015';
const patient = { ipNo: IP, diagnosis: 'Fake diagnosis', todos: [], dailyRounds: [] } as unknown as Patient;

/** A saveRound that behaves like the server being unreachable: the round is queued. */
const queueingSave = vi.fn(async (ip: string, round: { date: string; roundNote?: string }) => {
  enqueue('upsert_round', { patient_ip_no: ip, hospital_id: 'h-1', date: round.date, note: '', todos: [], round_note: round.roundNote });
  return { status: 'queued' as const };
});

beforeEach(() => {
  clearMainQueue();
  clearDeadLetterQueue();
  localStorage.clear();
  queueingSave.mockClear();
});

async function typeAndSaveWhileServerUnreachable() {
  const hook = renderHook(() => useRoundNote(patient, TODAY, queueingSave, () => {}));
  act(() => hook.result.current.change('Offline check, fake patient.'));
  act(() => hook.result.current.save());
  await waitFor(() => expect(hook.result.current.state).toBe('queued'));
  return hook;
}

describe('useRoundNote — a note kept on this phone, then sent in the background', () => {
  it('shows "saved" once the queued note has been sent', async () => {
    const hook = await typeAndSaveWhileServerUnreachable();

    act(() => dequeue(getQueue()[0].id));   // what the replay does once the server confirms

    expect(hook.result.current.state).toBe('saved');
  });

  it('shows "not saved yet" if the note was set aside after repeated refusals, and keeps the text', async () => {
    const hook = await typeAndSaveWhileServerUnreachable();

    act(() => { moveToDeadLetter(getQueue()[0].id, 'max_attempts_exceeded (5)'); });

    expect(hook.result.current.state).toBe('dirty');
    expect(hook.result.current.text).toBe('Offline check, fake patient.');
    expect(loadDraft(TODAY, IP)?.text).toBe('Offline check, fake patient.');
  });

  it('stays "kept on this phone" while the note is still waiting, even if other changes are sent', async () => {
    const hook = await typeAndSaveWhileServerUnreachable();
    act(() => enqueue('insert_vital', { patient_ip_no: IP }));

    act(() => dequeue(getQueue().find(op => op.type === 'insert_vital')!.id));

    expect(hook.result.current.state).toBe('queued');
  });

  it('never claims "saved" for a note that was not in the queue to begin with', async () => {
    const notQueued = vi.fn(async () => ({ status: 'queued' as const }));
    const hook = renderHook(() => useRoundNote(patient, TODAY, notQueued, () => {}));
    act(() => hook.result.current.change('Pin sites clean.'));
    act(() => hook.result.current.save());
    await waitFor(() => expect(hook.result.current.state).toBe('queued'));

    act(() => { enqueue('insert_vital', { patient_ip_no: IP }); dequeue(getQueue()[0].id); });

    expect(hook.result.current.state).toBe('queued');
  });
});
