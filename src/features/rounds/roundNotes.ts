/**
 * roundNotes.ts — pure helpers for the round note (no React, no network).
 */
import { DailyRound } from '../../../types';

/** Where a note currently is. The screen always shows exactly one of these. */
export type NoteSaveState =
  | 'clean'    // nothing typed that the server does not already have
  | 'dirty'    // typed, not sent yet (kept as a draft on this phone)
  | 'saving'   // request in flight
  | 'saved'    // the server confirmed it
  | 'queued'   // the server could not be reached or refused; kept on this phone, will be sent later
  | 'conflict'; // not saved: someone else changed the note first; the doctor must choose

/** Default quick phrases. Tapping one appends it to today's note. */
export const QUICK_PHRASES: readonly string[] = [
  'Afebrile', 'Wound dry', 'Distal NV intact', 'Pain controlled', 'Mobilising with walker', 'Continue same',
];

export const ROUND_NOTE_MAX_LENGTH = 4000; // mirrors chk_round_note_len in the database

const hasNote = (r: DailyRound) => (r.roundNote ?? '').trim() !== '';

/** The round for `today`, if one exists. */
export function findTodayRound(rounds: readonly DailyRound[] | undefined, today: string): DailyRound | undefined {
  return (rounds ?? []).find(r => r.date === today);
}

/**
 * How many of `patients` have a round for `today`. The one rule behind every
 * "x of y rounded" line (ward headers, the Round Mode ward picker and progress).
 */
export function countRoundedToday(
  patients: readonly { dailyRounds?: readonly DailyRound[] }[],
  today: string,
): number {
  return patients.filter(p => findTodayRound(p.dailyRounds, today) !== undefined).length;
}

/**
 * The most recent real note written BEFORE `today` — what the doctor reads
 * first on a round. Days whose round has no note text are skipped, so a
 * weekend gap still shows Friday's note. The legacy `note` field (a copy of
 * the diagnosis) is never treated as a note.
 */
export function findPreviousNote(rounds: readonly DailyRound[] | undefined, today: string): DailyRound | undefined {
  return [...(rounds ?? [])]
    .filter(r => r.date < today && hasNote(r))
    .sort((a, b) => b.date.localeCompare(a.date))[0];
}

/** Append a quick phrase as its own sentence. Never duplicates a phrase already in the text. */
export function appendPhrase(text: string, phrase: string): string {
  const trimmed = text.replace(/\s+$/, '');
  if (trimmed.toLowerCase().includes(phrase.toLowerCase())) return text;
  if (trimmed === '') return `${phrase}. `;
  const needsStop = !/[.!?;:]$/.test(trimmed);
  return `${trimmed}${needsStop ? '.' : ''} ${phrase}. `.slice(0, ROUND_NOTE_MAX_LENGTH);
}

/**
 * Both notes in one text, theirs first (it was saved first), separated by a
 * blank line. Used for "Keep both", and automatically when a note written
 * offline meets a newer note on reconnect — nobody is watching the screen
 * then, and neither text may be dropped.
 */
export function combineNotes(theirs: string, mine: string): string {
  const a = theirs.trim();
  const b = mine.trim();
  if (a === '') return b;
  if (b === '' || a.includes(b)) return a;
  if (b.includes(a)) return b;
  return `${a}\n\n${b}`.slice(0, ROUND_NOTE_MAX_LENGTH);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Yesterday", or "11 Nov" for older dates. `date` and `today` are YYYY-MM-DD. */
export function dayLabel(date: string, today: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const diffDays = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d)) / 86_400_000);
  if (diffDays === 1) return 'Yesterday';
  return `${d} ${MONTHS[m - 1]}`;
}

/** "09:20" in the device's time zone, or '' when the stamp is missing or unreadable. */
export function timeLabel(iso: string | undefined): string {
  if (!iso) return '';
  const t = new Date(iso);
  if (isNaN(t.getTime())) return '';
  return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}

/** "Yesterday · Dr R · 09:20" — parts that are unknown are left out. */
export function noteMeta(round: DailyRound, today: string): string {
  return [dayLabel(round.date, today), round.roundNoteBy, timeLabel(round.roundNoteAt)].filter(Boolean).join(' · ');
}

// ─── Drafts ──────────────────────────────────────────────────────────────────
// What is typed is written to the phone on every keystroke, so a call, a
// crash or a dead battery cannot lose it. The key starts with the date so
// RoundMode's existing clean-up of "mediward_round_draft_<date>…" older than
// two days keeps working.

const DRAFT_PREFIX = 'mediward_round_draft_';
export const draftKey = (date: string, ipNo: string) => `${DRAFT_PREFIX}${date}_${ipNo}`;

/** A draft and the version of the server note it was started from. */
export interface NoteDraft {
  text: string;
  /** round_note_at the doctor last saw before typing; null = there was no note. */
  baseNoteAt: string | null;
}

export function loadDraft(date: string, ipNo: string): NoteDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(date, ipNo));
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<NoteDraft> | null;
    if (!parsed || typeof parsed.text !== 'string') return null;
    return { text: parsed.text, baseNoteAt: typeof parsed.baseNoteAt === 'string' ? parsed.baseNoteAt : null };
  } catch { return null; }
}

export function saveDraft(date: string, ipNo: string, draft: NoteDraft): void {
  try { localStorage.setItem(draftKey(date, ipNo), JSON.stringify(draft)); } catch { /* storage full or blocked */ }
}

export function clearDraft(date: string, ipNo: string): void {
  try { localStorage.removeItem(draftKey(date, ipNo)); } catch { /* ignore */ }
}

/**
 * Delete the draft for this patient and day only if it holds exactly the note
 * that was just sent. A draft with newer typing is kept: it is not on the
 * server yet.
 */
export function clearDraftIfSent(date: string, ipNo: string, sentNote: string): void {
  const draft = loadDraft(date, ipNo);
  if (draft && draft.text.trim() === sentNote.trim()) clearDraft(date, ipNo);
}

/**
 * Move every draft from one patient number to another. A draft already there
 * is kept, and the moved one is added to it: neither text may be lost.
 */
export function moveDrafts(from: string, to: string): void {
  try {
    const suffix = `_${from}`;
    const dates = Object.keys(localStorage)
      .filter(k => k.startsWith(DRAFT_PREFIX) && k.endsWith(suffix))
      .map(k => k.slice(DRAFT_PREFIX.length, -suffix.length))
      .filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date));
    for (const date of dates) {
      const moved = loadDraft(date, from);
      const there = loadDraft(date, to);
      clearDraft(date, from);
      if (moved) saveDraft(date, to, there ? { ...there, text: combineNotes(there.text, moved.text) } : moved);
    }
  } catch { /* storage blocked: there are no drafts then */ }
}

// ─── Queued notes ────────────────────────────────────────────────────────────

/** The parts of a queued change this file needs to recognise a queued round note. */
interface QueuedChange { type: string; payload: unknown }

/** True if `change` is a round note for this patient and day (not an orders-only round). */
export function isQueuedNoteFor(change: QueuedChange, ipNo: string, date: string): boolean {
  if (change.type !== 'upsert_round') return false;
  const row = change.payload as { patient_ip_no?: unknown; date?: unknown; round_note?: unknown } | null;
  return !!row && row.patient_ip_no === ipNo && row.date === date && row.round_note !== undefined;
}

/**
 * Where a note that was 'queued' is now, judged from the queue on the phone:
 *  - 'queued': still waiting to be sent;
 *  - 'dirty':  set aside after repeated refusals: not on the server, so the
 *              doctor must see "Not saved yet" and can send it again;
 *  - 'saved':  left the queue normally, so the server confirmed it.
 */
export function queuedNoteState(
  waiting: readonly QueuedChange[], setAside: readonly QueuedChange[], ipNo: string, date: string,
): 'queued' | 'dirty' | 'saved' {
  if (waiting.some(c => isQueuedNoteFor(c, ipNo, date))) return 'queued';
  if (setAside.some(c => isQueuedNoteFor(c, ipNo, date))) return 'dirty';
  return 'saved';
}
