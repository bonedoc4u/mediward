/** Staff of a paused hospital are signed out, told why, and leave no patients on the phone (audit SEC-110). */
import { test, expect } from '@playwright/test';
import { fillLogin, signIn } from './helpers';

// In WebKit a request made through the service worker skips page.route.
test.use({ serviceWorkers: 'block' });

test('the hospital is paused while signed in, and at the next sign-in', async ({ page }) => {
  await signIn(page);
  const savedLists = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.includes('patients_')).length);
  await expect.poll(savedLists).toBeGreaterThan(0);

  // Only the answers are replaced: the test hospital is needed by the other tests.
  await page.route('**/rest/v1/rpc/my_staff_status', route => route.fulfill({ json: 'suspended' }));
  await page.route('**/rest/v1/rpc/get_app_user_by_email', route => route.fulfill({ json: [] }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  await expect(page.getByText(/Changes not sent yet stay on this phone/)).toBeInViewport({ ratio: 1 });
  await expect(page.locator('input[type="email"]')).toBeVisible();
  expect(await savedLists()).toBe(0);

  await fillLogin(page);
  await expect(page.getByText(/access to MediWard is paused\. Please contact/).last()).toBeVisible();
  await expect(page.locator('input[type="email"]')).toBeVisible();
});
