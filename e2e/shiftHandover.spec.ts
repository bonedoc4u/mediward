/**
 * e2e/shiftHandover.spec.ts — the shift handover PDF, made by the real app,
 * lists every patient the resident can see (audit CLIN-306).
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

test('every patient on screen is in the shift handover PDF', async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
  await signIn(page);
  const download = page.waitForEvent('download');
  if (isMobile) {
    await page.getByRole('button', { name: 'More actions' }).filter({ visible: true }).click();
    await page.getByRole('menuitem', { name: 'Shift handover (PDF)' }).click();
  } else {
    await page.getByTitle('Download shift handover as PDF').click();
  }
  // The text of these PDFs is stored as plain letters.
  const pdf = readFileSync(await (await download).path(), 'latin1');
  for (const ip of ['TEST-E2E-001', 'TEST-E2E-002', 'TEST-E2E-003']) expect(pdf).toContain(`IP ${ip}`);
  expect(pdf).not.toContain('cleared');
});
