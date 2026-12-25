/**
 * e2e/xrayFile.spec.ts — a resident can still add an X-ray, see it and delete
 * it now that the server checks the role, type and size (audit SEC-107).
 */
import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

test('a resident adds an X-ray, sees it, and deletes it', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
  await signIn(page);
  await page.goto('/#/radiology/TEST-E2E-001');
  await expect(page.getByText('E2E Patient One').filter({ visible: true }).first()).toBeVisible();

  const picture = await page.screenshot({ type: 'png' }); // any real picture will do
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'fake-xray.png', mimeType: 'image/png', buffer: picture });
  const added = page.waitForResponse(r => r.url().includes('/storage/v1/object/radiology/') && r.request().method() === 'POST');
  const recorded = page.waitForResponse(r => r.url().includes('/rest/v1/imaging') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await added).status()).toBe(200);
  expect((await recorded).ok()).toBe(true);
  const image = page.locator('img[src*="/object/sign/radiology/"]').filter({ visible: true });
  await expect(image).toHaveCount(1);
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

  page.on('dialog', d => void d.accept());
  const removed = page.waitForResponse(r => r.url().includes('/storage/v1/object/radiology') && r.request().method() === 'DELETE');
  const unrecorded = page.waitForResponse(r => r.url().includes('/rest/v1/imaging') && r.request().method() === 'DELETE');
  await image.locator('xpath=following-sibling::button').click();
  // A refused delete answers "nothing removed", so look at what was removed.
  expect(await (await removed).json()).toHaveLength(1);
  expect((await unrecorded).ok()).toBe(true);
  await expect(image).toHaveCount(0);
});
