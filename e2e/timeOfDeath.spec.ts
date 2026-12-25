/**
 * e2e/timeOfDeath.spec.ts — the time of death is typed, checked and confirmed,
 * and DAMA suggests the real time (audit DATA-208). The save is stopped on its
 * way out, so no test patient is discharged.
 */
import { test, expect, type Page } from '@playwright/test';
import { signIn } from './helpers';

// Service workers would make the save themselves, out of this test's reach.
test.use({ timezoneId: 'Asia/Kolkata', serviceWorkers: 'block' });

/** YYYY-MM-DDTHH:mm in India, `minutes` from now. */
const india = (minutes: number) => new Date(Date.now() + (330 + minutes) * 60_000).toISOString().slice(0, 16); // eslint-disable-line no-restricted-syntax -- shifted to India by hand, to check the app's own way

async function openDocument(page: Page, name: string) {
  await page.goto('/#/discharge/TEST-E2E-002');
  await page.getByRole('button', { name, exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
  await signIn(page);
});

test('death summary: no suggested time, a future one is refused, the right one is confirmed', async ({ page }) => {
  await openDocument(page, 'Death Summary');
  const time = page.getByLabel('Date & Time of Death');
  const save = page.getByRole('button', { name: 'Save Death Summary' });
  await expect(time).toHaveValue('');
  await expect(page.getByText('Not entered yet.')).toBeVisible();
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Enter the date and time of death.' })).toBeVisible();

  await time.fill(india(60));
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'in the future' })).toBeVisible();

  const died = india(-10);
  await time.fill(died);
  await save.click();
  const question = page.getByRole('dialog', { name: 'Is this time of death correct?' });
  await expect(question).toContainText('E2E Patient Two');
  await question.getByRole('button', { name: 'Go back' }).click();
  await expect(question).toBeHidden();

  await page.route('**/rest/v1/patients*', route =>
    (route.request().method() === 'PATCH' ? route.abort() : route.continue()));
  const sent = page.waitForRequest(r => r.url().includes('/rest/v1/patients') && r.method() === 'PATCH');
  await save.click();
  await question.getByRole('button', { name: 'Yes, save death summary' }).click();
  expect((await sent).postDataJSON()).toMatchObject({
    dod: died.slice(0, 10), patient_status: 'Discharged', death_summary: { dateTimeOfDeath: died },
  });
});

test('DAMA suggests the time it is in India', async ({ page }) => {
  await openDocument(page, 'DAMA');
  const suggested = await page.locator('input[type="datetime-local"]').inputValue();
  expect([india(-1), india(0)]).toContain(suggested);
});
