/**
 * A record belongs to a patient and that patient's hospital (audit F1).
 *
 * This reads the migration files. The live proof, with two made-up hospitals
 * and every role, is scripts/check-two-hospitals.sql (CI: db-rebuild.yml).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readMigration, migrationsAfter } from './helpers/migrations';
import { isPatientGoneError } from '../utils/saveConflict';

const FILE = '20261224100000_records_linked_to_hospital.sql';
const code = (sql: string) => sql.replace(/--.*$/gm, '');
const sql = code(readMigration(FILE));
const TABLES = ['rounds', 'labs', 'imaging', 'patient_vitals', 'nursing_notes',
  'medications_prescribed', 'med_administrations', 'consult_requests', 'handovers'];

describe('records linked to patient and hospital', () => {
  it('links all nine tables, after checking the same nine for wrong rows', () => {
    const lists = [...sql.matchAll(/ARRAY\[('rounds'[\s\S]*?)\]/g)].map(m => [...m[1].matchAll(/'(\w+)'/g)].map(x => x[1]));
    expect(lists).toEqual([TABLES, TABLES]);
    expect(sql).toMatch(/FOREIGN KEY \(patient_ip_no, hospital_id\)\s+REFERENCES public\.patients \(ip_no, hospital_id\)/);
  });

  it('keeps the link names, so the app still recognises a save it refuses', () => {
    expect(sql).toMatch(/t \|\| '_patient_ip_no_fkey'/);
    expect(isPatientGoneError(new Error(
      'insert or update on table "labs" violates foreign key constraint "labs_patient_ip_no_fkey"'))).toBe(true);
  });

  it('is not undone later: no link by IP number alone, no "or the patient is ours" rule', () => {
    for (const f of migrationsAfter(FILE)) {
      const later = code(readMigration(f));
      expect(later, f).not.toMatch(/FOREIGN KEY \("?patient_ip_no"?\)/i);
      expect(later, f).not.toMatch(/patient_ip_no"? IN \(\s*SELECT/i);
    }
  });

  it('is checked with two hospitals in CI', () => {
    const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/db-rebuild.yml'), 'utf8');
    expect(workflow).toMatch(/psql .*ON_ERROR_STOP=1 < scripts\/check-two-hospitals\.sql/);
  });
});
