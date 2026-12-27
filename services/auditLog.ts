/**
 * The activity log: sign-ins, records and scans opened, documents exported.
 * Changes are not logged from here: the database writes those itself
 * (table change_history, audit SEC-106).
 */
import type { AuditEntry } from '../types';
import { supabase } from '../lib/supabase';
import { removeFromStorage } from './persistence';
import { fetchLatestChanges, type ChangeEntry } from '../src/features/history/historyApi';
import { changeLines, entryTitle, lineText } from '../src/features/history/describeChange';

// Earlier versions kept a copy of the log, with patient names, on each phone.
removeFromStorage('audit_log');

/** The server takes the user's identity from the login, never from the app. */
export function logAuditEvent(
  action: Extract<AuditEntry['action'], 'LOGIN' | 'LOGOUT' | 'VIEW' | 'EXPORT'>,
  entity: string,
  entityId: string,
  details: string,
): void {
  supabase.rpc('insert_audit_event', { p_action: action, p_entity: entity, p_entity_id: entityId, p_details: details })
    .then(({ error }) => { if (error) console.warn('[AuditLog] not written:', error.message); });
}

/** A document with patient data left the app. */
export function logExport(document: string, of: { ipNo: string } | { patients: number }): void {
  const one = 'ipNo' in of;
  logAuditEvent('EXPORT', one ? 'patient' : 'patient_list', one ? of.ipNo : '',
    one ? `Exported: ${document}` : `Exported: ${document} (${of.patients} patient${of.patients === 1 ? '' : 's'})`);
}

const changeToEntry = (c: ChangeEntry): AuditEntry => {
  const lines = changeLines(c);
  return {
    id: `change-${c.id}`, timestamp: c.at, userId: '', userName: c.who,
    // Removing a patient keeps the row and sets deleted_at; to a reader it is a deletion.
    action: c.table === 'patients' && c.changes.deleted_at?.to ? 'DELETE' : c.action,
    entity: c.table, entityId: c.ipNo ?? c.rowId,
    details: `${entryTitle(c)}. ${lines.slice(0, 3).map(lineText).join('; ')}${lines.length > 3 ? '; …' : ''}`,
  };
};

/** The latest activity and changes together, newest first. */
export async function fetchAuditLog(limit = 200): Promise<AuditEntry[]> {
  const [log, changes] = await Promise.all([
    supabase.from('audit_log').select('*').order('created_at', { ascending: false }).limit(limit),
    fetchLatestChanges(limit),
  ]);
  if (log.error) throw new Error('The audit log could not be loaded. Check your connection.');
  const activity = (log.data ?? []).map((row): AuditEntry => ({
    id: row.id, timestamp: row.created_at, userId: row.user_id, userName: row.user_name,
    action: row.action, entity: row.entity, entityId: row.entity_id, details: row.details,
  }));
  return [...activity, ...changes.map(changeToEntry)]
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, limit);
}
