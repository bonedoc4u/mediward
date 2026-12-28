/** Someone removed from the team is signed out, told why, and leaves no patients on the phone. */
import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

// In WebKit a request made through the service worker skips page.route.
test.use({ serviceWorkers: 'block' });

test('removed from the team while signed in', async ({ page }) => {
  await signIn(page);
  const savedLists = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.includes('patients_')).length);
  await expect.poll(savedLists).toBeGreaterThan(0);

  // Only the answer is replaced: the test login is needed by the other tests.
  await page.route('**/rest/v1/rpc/my_staff_status', route => route.fulfill({ json: 'removed' }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  await expect(page.getByText(/no longer on this hospital’s team/)).toBeInViewport({ ratio: 1 });
  await expect(page.locator('input[type="email"]')).toBeVisible();
  expect(await savedLists()).toBe(0);
});
