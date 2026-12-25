/**
 * Guards the rules on the X-ray files (audit SEC-107): any role could replace
 * or delete them, because the files checked the hospital only.
 *
 * CI has no file storage in this suite, so this reads the migrations. The live
 * check is scripts/check-xray-file-rules.mjs (throwaway database only).
 */
import { describe, it, expect, vi } from 'vitest';
import { migrationsAfter, readMigration } from './helpers/migrations';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
import { ALLOWED_MIME_TYPES, MAX_FILE_SIZE_BYTES } from '../services/storageService';

const FILE = '20261225100000_xray_file_rules.sql';
const code = (file: string) => readMigration(file).replace(/--.*$/gm, '');
const policy = (action: string) =>
  code(FILE).match(new RegExp(`CREATE POLICY "radiology_hospital_${action}"[^;]*;`, 'i'))?.[0] ?? '';

describe('X-ray file rules', () => {
  it.each(['insert', 'delete'])('%s needs the own hospital’s folder and investigations:write', action => {
    expect(policy(action)).toContain("bucket_id = 'radiology'");
    expect(policy(action)).toContain('(storage.foldername(name))[1] = (SELECT public.get_my_hospital_id())::text');
    expect(policy(action)).toContain("AND (SELECT public.current_user_can('investigations:write'))");
  });

  it('nobody may replace a file', () => {
    expect(code(FILE)).toContain('DROP POLICY IF EXISTS "radiology_hospital_update"');
    expect(code(FILE)).not.toMatch(/FOR (UPDATE|ALL)/i);
  });

  it('the server takes exactly the types and size the app takes', () => {
    const list = code(FILE).match(/allowed_mime_types = ARRAY\[([^\]]*)\]/)![1];
    expect([...list.matchAll(/'([^']+)'/g)].map(m => m[1]).sort()).toEqual([...ALLOWED_MIME_TYPES].sort());
    expect(Number(code(FILE).match(/file_size_limit = (\d+)/)![1])).toBe(MAX_FILE_SIZE_BYTES);
  });

  it('no later migration changes them unnoticed', () => {
    // If one must, check it with the live script, then list it here.
    const REVIEWED: string[] = [];
    const later = migrationsAfter(FILE).filter(f => /storage\W+(objects|buckets)/i.test(code(f)));
    expect(later).toEqual(REVIEWED);
  });
});
