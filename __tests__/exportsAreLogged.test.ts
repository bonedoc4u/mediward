/** Audit SEC-120: every file that hands patient data out of the app must log it. */
import { it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const EXPORTS = /\b(?:doc|pdf)\.save\(|\.download = |XLSX\.writeFile\(/;
/** downloadFhirBundle there is not used by any screen. */
const NOT_USED = ['services/fhirService.ts'];

const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(f => {
  const p = path.join(dir, f.name);
  return f.isDirectory() ? files(p) : /\.tsx?$/.test(f.name) ? [p] : [];
});

it('logs every download, PDF and Excel file', () => {
  const all = ['components', 'src', 'services', 'utils'].flatMap(files).filter(f => !NOT_USED.includes(f));
  const exporting = all.map(f => ({ f, code: fs.readFileSync(f, 'utf-8') })).filter(x => EXPORTS.test(x.code));
  expect(exporting.length).toBeGreaterThan(8);
  const missing = exporting.filter(({ code }) =>
    (code.match(new RegExp(EXPORTS, 'g')) ?? []).length > (code.match(/\blogExport\(/g) ?? []).length);
  expect(missing.map(x => x.f)).toEqual([]);
});
