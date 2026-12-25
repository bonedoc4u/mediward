/**
 * e2e/dischargeSummary.spec.ts — the discharge summary leaves the condition at
 * discharge to the doctor, and makes no PDF without it (audit CLIN-305).
 * Nothing is saved.
 */
import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

test('no invented condition, and no PDF until it is written', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
  await signIn(page);
  await page.goto('/#/discharge/TEST-E2E-002');
  const condition = page.getByRole('textbox', { name: 'Condition at Discharge' });
  await expect(condition).toHaveValue('');
  await expect(page.getByRole('textbox', { name: 'Hospital Course' })).not.toHaveValue(/performed|uneventful|conservatively/);

  await page.getByRole('button', { name: 'Export PDF' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Write the condition at discharge first' })).toBeVisible();
  await expect(condition).toBeFocused();

  await condition.fill('Comfortable, walking with a frame');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PDF' }).click();
  expect((await download).suggestedFilename()).toContain('DischargeSummary_TEST-E2E-002');
});
