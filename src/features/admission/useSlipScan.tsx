/**
 * useSlipScan — reads a photographed admission slip into the admission form.
 *
 * A reading belongs to the form it was started in: once that form is closed
 * the answer is dropped, however late it comes. Never while editing: a slip
 * replaces the IP number, and that decides whose record is saved (CLIN-309).
 * No photo leaves before the patient or guardian agreed to it (SEC-108).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { supabase } from '../../../lib/supabase';
import type { Patient } from '../../../types';
import type { AdmitFormState } from './admitForm';
import PhotoConsentDialog from './PhotoConsentDialog';
import SamePatientDialog from './SamePatientDialog';
import { scanErrorText } from './scanErrorText';
import { slipFields, type SlipReading } from './slipFields';
import { compressImageBase64, readAsBase64 } from './slipImage';

interface Options {
  isOpen: boolean;
  /** The patient being edited; null while admitting. */
  record: Patient | null;
  comorbidityMap: { short: string; full: string }[];
  /** Who the form is already about, or null. */
  holds: () => string | null;
  /** Clears what belongs to the patient before. */
  onDifferentPatient: () => void;
  /** The patient in the form already agreed to have a slip photo read. */
  agreed: () => boolean;
  /** A photo is on its way to be read, with the patient's agreement. */
  onStart: () => void;
  onRead: (fields: Partial<AdmitFormState>, comorbidities: string[]) => void;
}

const NOTHING_READ = {
  values: {} as Record<string, string>, comorbidities: [] as string[],
  mobileConflict: null as string | null, unrecognised: [] as string[],
};

export function useSlipScan({ isOpen, record, comorbidityMap, holds, agreed, onDifferentPatient, onStart, onRead }: Options) {
  const scanInputRef = useRef<HTMLInputElement>(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  // What the scan set for each field: the badge shows while the value matches.
  const [read, setRead] = useState(NOTHING_READ);
  const [showOcrBanner, setShowOcrBanner] = useState(false);
  const [question, setQuestion] = useState<{ samePatient: string } | 'consent' | null>(null);

  // Changes whenever the form opens, closes or starts another scan.
  const turn = useRef(0);
  // Acted on only when a photo arrives, so a cancelled camera clears nothing.
  const differentPatient = useRef(false);
  // The next photo may be sent. Without this nothing leaves, whichever way it came.
  const maySend = useRef(false);

  const forget = () => {
    setScanError(null);
    setRead(NOTHING_READ);
    setShowOcrBanner(false);
  };

  useEffect(() => {
    turn.current += 1;
    differentPatient.current = false;
    maySend.current = false;
    setScanLoading(false);
    setQuestion(null);
    forget();
  }, [isOpen, record]);

  const scan = async (base64: string, mimeType: string) => {
    if (!maySend.current) return;
    maySend.current = false;
    const mine = ++turn.current;
    if (differentPatient.current) onDifferentPatient();
    differentPatient.current = false;
    onStart();
    forget();
    setScanLoading(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Compress before upload (12 MP photo → ~250 KB)
      const image = await compressImageBase64(base64, mimeType);
      if (turn.current !== mine) return;
      // Edge function cold-starts can take ~10 s; network issues shouldn't hang forever.
      const { data, error } = await Promise.race([
        supabase.functions.invoke('parse-admission-slip', {
          body: { image: image.base64, mimeType: image.mimeType, comorbidityMap, photoConsent: true },
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Scan timed out (30 s) — check your internet connection and try again')), 30_000);
        }),
      ]);
      const refusal = error ? await scanErrorText(error) : null;
      if (turn.current !== mine) return;
      if (refusal) throw new Error(refusal);

      const slip = data as SlipReading;
      const fields = slipFields(slip);
      const comorbidities = slip.comorbidities ?? [];
      onRead(fields, comorbidities);
      setRead({
        values: fields as Record<string, string>,
        comorbidities,
        mobileConflict: slip.mobile_conflict || null,
        unrecognised: comorbidities.filter(c => !comorbidityMap.some(e => e.full === c)),
      });
      setShowOcrBanner(Object.keys(fields).length + comorbidities.length > 0);
    } catch (err: unknown) {
      if (turn.current !== mine) return;
      const msg = err instanceof Error ? err.message : String(err);
      setScanError(msg || 'Scan failed — please enter details manually.');
    } finally {
      clearTimeout(timer);
      if (turn.current === mine) setScanLoading(false);
      if (scanInputRef.current) scanInputRef.current.value = '';
    }
  };

  const handleScanFile = async (file: File) => {
    const mine = turn.current;
    try {
      const base64 = await readAsBase64(file);
      if (turn.current === mine) await scan(base64, file.type || 'image/jpeg');
    } catch {
      if (turn.current === mine) setScanError('This photo could not be read. Please try again.');
    }
  };

  const takePhoto = async () => {
    const mine = turn.current;
    if (Capacitor.isNativePlatform()) {
      try {
        const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');
        const photo = await Camera.getPhoto({
          quality: 60,
          allowEditing: false,
          resultType: CameraResultType.Base64,
          source: CameraSource.Prompt,
        });
        if (photo.base64String) {
          // Camera native UI suspends the WebView — refresh the auth token before
          // making any Supabase calls so a stale token doesn't block OCR or the save.
          try { await supabase.auth.refreshSession(); } catch { /* non-fatal */ }
          if (turn.current === mine) await scan(photo.base64String, `image/${photo.format ?? 'jpeg'}`);
        }
        return;
      } catch {
        // User cancelled or camera unavailable — fall through to file input
      }
    }
    if (turn.current === mine) scanInputRef.current?.click();
  };

  const triggerScan = () => {
    if (record) return;
    differentPatient.current = false;
    maySend.current = false;
    const who = holds();
    setQuestion(who ? { samePatient: who } : 'consent');
  };

  const photoAgreed = () => {
    maySend.current = true;
    setQuestion(null);
    void takePhoto();
  };

  const answerSame = (different: boolean) => {
    differentPatient.current = different;
    if (!different && agreed()) photoAgreed();
    else setQuestion('consent');
  };

  /** Typed by hand instead. What belongs to a patient before must not stay under the new one. */
  const photoRefused = () => {
    if (differentPatient.current) { onDifferentPatient(); forget(); }
    differentPatient.current = false;
    setQuestion(null);
  };

  return {
    scanInputRef, scanLoading, scanError, showOcrBanner, setShowOcrBanner, handleScanFile, triggerScan,
    ocrValues: read.values,
    ocrComorbidities: read.comorbidities,
    ocrMobileConflict: read.mobileConflict,
    ocrUnrecognised: read.unrecognised,
    ocrFilledCount: Object.keys(read.values).length + read.comorbidities.length,
    scanQuestion: question === 'consent' ? (
      <PhotoConsentDialog
        clearsForm={differentPatient.current}
        onAgreed={photoAgreed} onRefused={photoRefused} onCancel={() => setQuestion(null)}
      />
    ) : question && (
      <SamePatientDialog
        who={question.samePatient} onSame={() => answerSame(false)} onDifferent={() => answerSame(true)}
        onCancel={() => setQuestion(null)}
      />
    ),
  };
}
