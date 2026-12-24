import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth, usePatients } from '../../../contexts/AppContext';
import { toast } from '../../../utils/toast';
import { parseBed, type BedPlace } from './bed';
import BedTakenDialog from './BedTakenDialog';
import { whoHasBed } from './whoHasBed';

interface Question extends BedPlace { holders: string[]; answer: (useAnyway: boolean) => void }

/**
 * Every screen that puts a patient in a bed asks here first (audit F9).
 * `check` resolves to true when the bed may be used: free, or the user said
 * so; false: choose another; undefined: the screen was closed meanwhile, so
 * save nothing. Render `bedQuestion` in the same component.
 * `isOpen` is for a screen that stays mounted while it is closed.
 */
export function useBedCheck(isOpen = true) {
  const { patients } = usePatients();
  const { user, viewingHospitalId } = useAuth();
  const [checking, setChecking] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  // Answered already, or already told: not asked twice for the same people.
  const told = useRef(new Set<string>());

  // Counts closings, so an answer that comes after one is not acted on.
  const closings = useRef(0);
  useEffect(() => () => { closings.current += 1; setQuestion(null); setChecking(false); }, [isOpen]);

  const hospitalId = viewingHospitalId ?? user?.hospitalId;
  const unit = user?.unit;
  const check = useCallback(async (place: BedPlace): Promise<boolean | undefined> => {
    if (!parseBed(place.bed)) return true;
    const opening = closings.current;
    setChecking(true);
    const { holders, complete } = await whoHasBed(place, patients, hospitalId, unit).finally(() => setChecking(false));
    if (closings.current !== opening) {
      toast.warning(`Closed before bed ${place.bed} was checked. Nothing was saved.`);
      return undefined;
    }
    const key = `${place.ward}|${place.bed}|`;
    if (holders.length === 0) {
      if (!complete && !told.current.has(key)) {
        told.current.add(key);
        toast.warning(`No connection: bed ${place.bed} was checked only against the patients on this phone.`);
      }
      return true;
    }
    const asked = key + holders.map(h => h.ipNo).sort().join();
    if (told.current.has(asked)) return true;
    const useAnyway = await new Promise<boolean>(answer => setQuestion({ ...place, holders: holders.map(h => h.label), answer }));
    setQuestion(null);
    if (useAnyway) told.current.add(asked);
    return useAnyway;
  }, [patients, hospitalId, unit]);

  const bedQuestion = question && (
    <BedTakenDialog
      ward={question.ward} bed={question.bed} holders={question.holders}
      onChoose={() => question.answer(false)} onUseAnyway={() => question.answer(true)}
    />
  );
  return { check, checking, bedQuestion };
}
