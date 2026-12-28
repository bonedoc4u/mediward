/**
 * Guards the rules that stop a suspended hospital (audit SEC-110). CI has no
 * login service, so this reads the files; the live check is
 * scripts/check-suspended-hospital.mjs (throwaway database only).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { migrationsAfter, readMigration, ROOT } from './helpers/migrations';

const FILE = '20261229100000_suspended_hospitals.sql';
const code = (file: string) => readMigration(file).replace(/--.*$/gm, '');
const body = (fn: string) => code(FILE).split(`FUNCTION public.${fn}(`)[1]?.split('$$;')[0] ?? '';

describe('a hospital that is not active has no access', () => {
  it.each(['get_my_hospital_id', 'current_user_can'])('%s answers only for an active hospital, or a superadmin', fn => {
    expect(body(fn)).toMatch(/\(h\.status = 'active' OR a\.role = 'superadmin'\)/);
  });

  it('the trial date stops nobody', () => {
    expect(code(FILE)).not.toContain('trial_ends_at');
  });

  it('no later migration changes the three functions unnoticed', () => {
    const REVIEWED: string[] = [];
    const later = migrationsAfter(FILE).filter(f =>
      /FUNCTION\W+(public\W+)?(get_my_hospital_id|current_user_can|my_staff_status)\b/i.test(code(f)));
    expect(later.filter(f => !REVIEWED.includes(f))).toEqual([]);
  });

  it('AI insights refuses a login without a readable staff record before anything is sent', () => {
    const fn = fs.readFileSync(path.join(ROOT, 'supabase/functions/clinical-insights/index.ts'), 'utf-8');
    const refuse = fn.search(/if \(!appUser\) \{\s+return new Response\([^;]+;/);
    expect(refuse).toBeGreaterThan(0);
    expect(refuse).toBeLessThan(fn.indexOf('await req.json()'));
  });
});
