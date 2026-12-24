/**
 * e2e/installBanner.spec.ts — the "Add to Home Screen" banner on iPhone must
 * not cover the Add patient button.
 *
 * Regression (iPhone Simulator, 11 Dec 2026): the banner sat on top of the
 * button for as long as it showed. Same login and seed as smoke.spec.ts.
 */
import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

test('install banner → the Add patient button moves above it', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-webkit', 'the banner is shown on phones only');

  // Unlike smoke.spec.ts, the banner is NOT dismissed in advance.
  await signIn(page);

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
