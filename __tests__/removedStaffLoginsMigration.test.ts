/**
 * Guards the rules that close a removed person's login. CI has no login
 * service, so this reads the migration; the live check is
 * scripts/check-removed-staff-logins.mjs (throwaway database only).
 */
import { describe, it, expect } from 'vitest';
import { migrationsAfter, readMigration } from './helpers/migrations';

const FILE = '20261228100000_removed_staff_logins.sql';
const code = (file: string) => readMigration(file).replace(/--.*$/gm, '');

describe('closing the login of removed staff', () => {
  it('runs on every removal, whichever way the row goes', () => {
    expect(code(FILE)).toMatch(/AFTER DELETE ON public\.app_users\s+FOR EACH ROW EXECUTE FUNCTION public\.close_login_of_removed_staff/);
  });

  it('blocks and never deletes a login', () => {
    expect(code(FILE)).not.toMatch(/DELETE FROM auth\.users/i);
    expect(code(FILE)).not.toContain('infinity');
  });

  it.each([
    ['close_login_of_removed_staff()', 'PUBLIC, anon, authenticated'],
    ['removed_staff_login(text, uuid)', 'PUBLIC, anon, authenticated'],
    ['my_staff_status()', 'PUBLIC, anon'],
  ])('%s cannot be called by %s', (fn, who) => {
    expect(code(FILE)).toContain(`REVOKE ALL ON FUNCTION public.${fn} FROM ${who};`);
  });

  it('no later migration changes them unnoticed', () => {
    // Adds the answer 'suspended'; 'removed' and who may call it stay the same.
    const REVIEWED = ['20261229100000_suspended_hospitals.sql'];
    const later = migrationsAfter(FILE).filter(f => /close_login_of_removed_staff|removed_staff_login|my_staff_status/i.test(code(f)));
    expect(later.filter(f => !REVIEWED.includes(f))).toEqual([]);
  });
});
