/**
 * allergyAnswer — the one place that decides what a patient's allergy record
 * means. An empty list alone says nothing: it is "none known" only when someone
 * chose that answer, otherwise "not recorded". A listed allergy always wins
 * (the database enforces the same rule).
 */
import type { Patient } from '../../../types';
import { withTyped } from './withTyped';

export type AllergyAnswer = 'has' | 'none' | 'not_asked';
export type AllergyRecord = Pick<Patient, 'drugAllergies' | 'noKnownAllergies'>;

export const allergyList = (p: AllergyRecord): string[] =>
  (p.drugAllergies ?? []).map(a => a.trim()).filter(Boolean);

export function allergyAnswer(p: AllergyRecord): AllergyAnswer {
  if (allergyList(p).length > 0) return 'has';
  return p.noKnownAllergies ? 'none' : 'not_asked';
}

/** The words every screen uses. */
export function allergyText(p: AllergyRecord): string {
  const answer = allergyAnswer(p);
  if (answer === 'has') return `Allergy: ${allergyList(p).join(', ')}`;
  return answer === 'none' ? 'No known drug allergies' : 'Allergies not recorded';
}

/** Would saving `local` remove an allergy that `stored` has? */
export function wouldLoseAllergy(local: AllergyRecord, stored: AllergyRecord): boolean {
  const kept = allergyList(local).map(a => a.toLowerCase());
  return allergyList(stored).some(a => !kept.includes(a.toLowerCase()));
}

// ─── What a form holds while someone is answering ───

export interface AllergyDraft {
  /** Null until someone chooses. */
  answer: AllergyAnswer | null;
  list: string[];
  /** Text still in the box. Saved too, so it is never lost. */
  typed: string;
}

export const UNANSWERED: AllergyDraft = { answer: null, list: [], typed: '' };

export const draftFrom = (p: AllergyRecord): AllergyDraft =>
  ({ answer: allergyAnswer(p), list: allergyList(p), typed: '' });

/** An unfinished admission kept on the phone, including one saved by the version before the three answers. */
export function restoreAllergyDraft(saved: {
  allergy?: AllergyDraft; drugAllergies?: string[]; customAllergyInput?: string;
}): AllergyDraft {
  if (saved.allergy) return saved.allergy;
  const list = saved.drugAllergies ?? [];
  const typed = saved.customAllergyInput ?? '';
  return { answer: list.length > 0 || typed.trim() ? 'has' : null, list, typed };
}

/** Why the draft cannot be saved yet, or null. */
export function allergyDraftError(d: AllergyDraft): string | null {
  if (!d.answer) return 'Choose an answer for drug allergies.';
  if (d.answer === 'has' && withTyped(d.list, d.typed).length === 0) {
    return 'Type the allergy, or choose another answer.';
  }
  return null;
}

export function allergyFields(d: AllergyDraft): Required<AllergyRecord> {
  const drugAllergies = withTyped(d.list, d.typed);
  return { drugAllergies, noKnownAllergies: d.answer === 'none' && drugAllergies.length === 0 };
}
