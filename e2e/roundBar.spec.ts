/**
 * e2e/roundBar.spec.ts — Round Mode's "Done · next" bar on an iPhone with a
 * home bar.
 *
 * Regression (iPhone Simulator, home-screen app, 11 Dec 2026): Round Mode hides
 * the tab bar, but the bar was still lifted by the home-bar inset, leaving a
 * strip under it where the page showed through. Playwright's WebKit has no
 * home bar, so the test gives the page one (--safe-area-bottom: 34px, as on
 * recent iPhones) and checks the bar reaches the bottom edge while its buttons
 * stay clear of the home bar.
 *
 * Same login and seed as smoke.spec.ts (see e2e/README.md).
 */
import { test, expect } from '@playwright/test';

const EMAIL    = process.env.TEST_USER_EMAIL;
const PASSWORD = process.env.TEST_USER_PASSWORD;
if (!EMAIL || !PASSWORD) {
  throw new Error('TEST_USER_EMAIL and TEST_USER_PASSWORD env vars are required — do not hardcode credentials');
}

const HOME_BAR = 34;

test('round mode → "Done · next" bar reaches the bottom edge, buttons clear of the home bar', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-webkit', 'phones only: from tablet width up the bar sits in the page');

  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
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

  await page.goto('/#/round-mode');
  await expect(page.getByRole('heading', { name: /start ward rounds/i })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /of \d+ rounded/ }).filter({ visible: true }).first().click();
  const done = page.getByRole('button', { name: /^Done ·/ });
  await expect(done).toBeVisible({ timeout: 10_000 });

  await page.addStyleTag({ content: `:root { --safe-area-bottom: ${HOME_BAR}px !important; }` });

  const { barBottom, doneBottom, screen } = await page.evaluate(() => {
    const bar = document.querySelector('.round-action-bar')!.getBoundingClientRect();
    const btn = [...document.querySelectorAll('.round-action-bar button')]
      .map(b => b.getBoundingClientRect().bottom);
    return { barBottom: bar.bottom, doneBottom: Math.max(...btn), screen: window.innerHeight };
  });

  expect(barBottom).toBeCloseTo(screen, 0);                 // no strip under the bar
  expect(doneBottom).toBeLessThanOrEqual(screen - HOME_BAR); // buttons clear of the home bar
});
