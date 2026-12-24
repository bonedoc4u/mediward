import { supabase } from '../lib/supabase';
import { assertAdmitted } from './syncQueue';
import { Investigation } from '../types';

/** Insert (or idempotently upsert) an imaging row into the normalized imaging table. */
export async function insertImaging(patientIpNo: string, inv: Investigation, hospitalId?: string): Promise<void> {
  assertAdmitted(patientIpNo);
  if (!hospitalId) throw new Error('insertImaging: hospitalId is required');
  const { error } = await supabase.from('imaging').upsert({
    id:            inv.id,
    patient_ip_no: patientIpNo,
    date:          inv.date,
    type:          inv.type,
    findings:      inv.findings,
    image_url:     inv.imageUrl || null,
    phase:         inv.phase ?? null,
    hospital_id:   hospitalId,
  }, { onConflict: 'id' });
  if (error) throw new Error(`insertImaging: ${error.message}`);
}

/** Delete an imaging row by its UUID. */
export async function deleteImaging(imagingId: string): Promise<void> {
  const { error } = await supabase.from('imaging').delete().eq('id', imagingId);
  if (error) throw new Error(`deleteImaging: ${error.message}`);
}
