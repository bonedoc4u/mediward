/**
 * e2e/installBanner.spec.ts — the "Add to Home Screen" banner on iPhone must
 * not cover the Add patient button.
 *
 * Regression (iPhone Simulator, 11 Dec 2026): the banner sat on top of the
 * button for as long as it showed. Same login and seed as smoke.spec.ts.
 */
import { test, expect } from '@playwright/test';

const EMAIL    = process.env.TEST_USER_EMAIL;
const PASSWORD = process.env.TEST_USER_PASSWORD;
if (!EMAIL || !PASSWORD) {
  throw new Error('TEST_USER_EMAIL and TEST_USER_PASSWORD env vars are required — do not hardcode credentials');
}

test('install banner → the Add patient button moves above it', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-webkit', 'the banner is shown on phones only');

  // Unlike smoke.spec.ts, the banner is NOT dismissed in advance.
  await page.goto('/#/login');
  await page.locator('input[type="email"]').fill(EMAIL!);
  await page.locator('input[type="password"]').fill(PASSWORD!);
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('input[type="password"]')).toHaveCount(0, { timeout: 30_000 });
  const accept = page.getByRole('button', { name: /accept & continue/i });
  if (await accept.isVisible()) {
    await page.getByRole('checkbox').check();
    await accept.click();
  }

  const fab = page.getByRole('button', { name: 'Add patient', exact: true }).filter({ visible: true }).first();
  await expect(fab).toBeVisible({ timeout: 30_000 });
  const banner = page.getByRole('banner').filter({ hasText: 'Add to Home Screen' });
  await expect(banner).toBeVisible({ timeout: 15_000 });   // appears 8 s after load
  await page.waitForTimeout(500);                           // let the button settle above it

  const fabBox = (await fab.boundingBox())!;
  const bannerBox = (await banner.boundingBox())!;
  expect(fabBox.y + fabBox.height).toBeLessThanOrEqual(bannerBox.y);

  // Dismissed: the button drops back to its usual place, above the tab bar.
  await page.getByLabel('Dismiss install banner').click();
  await page.waitForTimeout(500);
  expect((await fab.boundingBox())!.y).toBeGreaterThan(fabBox.y);
});
