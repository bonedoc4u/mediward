import { supabase } from '../lib/supabase';
import { assertAdmitted } from './syncQueue';
import { LabResult } from '../types';

/** One row of `labs` as the server returns it. */
export interface LabRowRead {
  id: string;
  date: string;
  type: string;
  value: number | string; // Postgres NUMERIC comes back as string via REST
  sample_time?: string | null; // 'HH:MM:SS'
  created_at?: string | null;
}

export const LAB_COLUMNS = 'id, date, type, value, sample_time, created_at';

export function rowToLab(row: LabRowRead): LabResult {
  return {
    id:    row.id,
    date:  row.date,
    type:  row.type as LabResult['type'],
    value: Number(row.value),
    ...(row.sample_time ? { sampleTime: row.sample_time.slice(0, 5) } : {}),
    ...(row.created_at ? { createdAt: row.created_at } : {}),
  };
}

const PATIENTS_PER_REQUEST = 100;
const ROWS_PER_REQUEST = 1000;

/**
 * Every lab result of the given patients, by IP number. A patient without
 * results is simply absent. The server caps how many rows one answer holds,
 * so this keeps asking until it has as many as the server counted; it throws
 * rather than return part of the results as if they were all.
 */
export async function fetchLabsForPatients(
  ipNos: string[], hospitalId?: string,
): Promise<Record<string, LabResult[]>> {
  const byPatient: Record<string, LabResult[]> = {};
  for (let i = 0; i < ipNos.length; i += PATIENTS_PER_REQUEST) {
    const group = ipNos.slice(i, i + PATIENTS_PER_REQUEST);
    let got = 0;
    let total = 1;
    while (got < total) {
      let query = supabase.from('labs')
        .select(`patient_ip_no, ${LAB_COLUMNS}`, { count: 'exact' })
        .in('patient_ip_no', group);
      if (hospitalId) query = query.eq('hospital_id', hospitalId);
      const { data, error, count } = await query.order('id').range(got, got + ROWS_PER_REQUEST - 1);
      if (error) throw new Error(`fetchLabsForPatients: ${error.message}`);
      const rows = (data ?? []) as unknown as (LabRowRead & { patient_ip_no: string })[];
      total = count ?? rows.length;
      if (rows.length === 0 && got < total) throw new Error('fetchLabsForPatients: the server returned only part of the results');
      for (const row of rows) (byPatient[row.patient_ip_no] ??= []).push(rowToLab(row));
      got += rows.length;
    }
  }
  return byPatient;
}

/** Insert a new lab result row into the normalized labs table.
 *  Uses upsert with ignoreDuplicates so replaying an offline-queue item is idempotent. */
export async function insertLab(patientIpNo: string, result: LabResult, hospitalId?: string): Promise<void> {
  assertAdmitted(patientIpNo);
  if (!hospitalId) throw new Error('insertLab: hospitalId is required');
  const { error } = await supabase.from('labs').upsert({
    id:            result.id,
    patient_ip_no: patientIpNo,
    date:          result.date,
    type:          result.type,
    value:         result.value,
    sample_time:   result.sampleTime ?? null,
    hospital_id:   hospitalId,
  }, { ignoreDuplicates: true });
  if (error) throw new Error(`insertLab: ${error.message}`);
}

/** Delete a lab result row by its UUID. */
export async function deleteLab(labId: string): Promise<void> {
  const { error } = await supabase.from('labs').delete().eq('id', labId);
  if (error) throw new Error(`deleteLab: ${error.message}`);
}
