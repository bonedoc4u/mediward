/** Reads the history that the database writes (table change_history; admins only). */
import { supabase } from '../../../lib/supabase';

export interface ChangeEntry {
  id: number;
  at: string;
  who: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  table: string;
  rowId: string;
  ipNo: string | null;
  /** By column. `from` is missing for something added, `to` for something deleted. */
  changes: Record<string, { from?: unknown; to?: unknown }>;
}

export const HISTORY_PAGE = 50;
const COLUMNS = 'id, changed_at, user_name, action, table_name, row_id, patient_ip_no, changes';

const toEntry = (row: {
  id: number; changed_at: string; user_name: string; action: ChangeEntry['action'];
  table_name: string; row_id: string; patient_ip_no: string | null; changes: ChangeEntry['changes'];
}): ChangeEntry => ({
  id: row.id, at: row.changed_at, who: row.user_name, action: row.action,
  table: row.table_name, rowId: row.row_id, ipNo: row.patient_ip_no, changes: row.changes,
});

/** One patient's history, newest first. `before` is the oldest entry already shown. */
export async function fetchPatientHistory(ipNo: string, before?: number): Promise<ChangeEntry[]> {
  let query = supabase.from('change_history').select(COLUMNS).eq('patient_ip_no', ipNo);
  if (before !== undefined) query = query.lt('id', before);
  const { data, error } = await query.order('id', { ascending: false }).limit(HISTORY_PAGE);
  if (error) throw new Error(`fetchPatientHistory: ${error.message}`);
  return (data ?? []).map(toEntry);
}

/** The latest changes in the hospital, newest first. */
export async function fetchLatestChanges(limit: number): Promise<ChangeEntry[]> {
  const { data, error } = await supabase.from('change_history').select(COLUMNS)
    .order('id', { ascending: false }).limit(limit);
  if (error) throw new Error(`fetchLatestChanges: ${error.message}`);
  return (data ?? []).map(toEntry);
}
