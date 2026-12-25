/**
 * e2e/history.spec.ts: the change history (audit SEC-106, DATA-209).
 *
 * The test login is a resident, who may not read the history, so the admin
 * screens here run on a faked role and faked rows. What each real login may
 * read is checked in the database (scripts/check-change-history.sql).
 */
import { test, expect } from '@playwright/test';
import { fillLogin, seededPatient, signIn } from './helpers';

test.use({ serviceWorkers: 'block' }); // else the faked answers below are bypassed

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
});

test('a resident has no History button; an order goes only after the question', async ({ page }) => {
  const logged: string[] = [];
  page.on('request', r => { if (r.url().includes('/rpc/insert_audit_event')) logged.push(r.postDataJSON().p_action); });
  await signIn(page);
  await seededPatient(page).click();
  await expect(page.getByRole('button', { name: 'Export' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'History', exact: true })).toHaveCount(0);

  await page.goto('/#/round-mode');
  await page.getByRole('button', { name: /of \d+ rounded/ }).filter({ visible: true }).first().click();
  const order = `E2E order ${Date.now()}`;
  const input = page.getByPlaceholder(/order|task/i).filter({ visible: true }).last();
  await input.fill(order);
  await input.press('Enter');
  const bin = page.getByRole('button', { name: `Delete task: ${order}` });
  await bin.click();
  const question = page.getByRole('dialog').filter({ hasText: 'Delete this order?' });
  await expect(question).toContainText(order);
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(bin).toBeVisible();
  await bin.click();
  await question.getByRole('button', { name: 'Delete order' }).click();
  await expect(bin).toHaveCount(0);

  // The app reports what was opened, never what was saved: the database does that itself.
  expect(logged).toContain('VIEW');
  expect(logged.filter(a => ['CREATE', 'UPDATE', 'DELETE'].includes(a))).toEqual([]);
});

test('an admin reads old and new values, and a failure is not shown as "no changes"', async ({ page }) => {
  // The role comes with the login token and again with the profile.
  await page.route(/\/auth\/v1\/(token|user)|\/rest\/v1\/(app_users|rpc\/get_app_user_by_email)/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll('"resident"', '"admin"') });
  });
  let fail = true;
  await page.route('**/rest/v1/change_history*', route => fail
    ? route.fulfill({ status: 500, json: { message: 'faked' } })
    : route.fulfill({ json: [{
        id: 2, changed_at: '2026-12-25T06:00:00Z', user_name: 'Dr Fake', action: 'UPDATE', table_name: 'patients',
        row_id: 'TEST-E2E-001', patient_ip_no: 'TEST-E2E-001',
        changes: { todos: { from: [{ id: '1', task: 'Repeat Hb', isDone: false }], to: [] }, bed: { from: 'A1', to: 'A9' } },
      }] }));
  await fillLogin(page);
  const accept = page.getByRole('button', { name: /accept & continue/i });
  const allUnits = page.getByText('All Units', { exact: true }); // admins choose a unit first
  await expect(accept.or(allUnits).first()).toBeVisible({ timeout: 30_000 });
  if (await accept.isVisible()) {
    await page.getByRole('checkbox').check();
    await accept.click();
  }
  await allUnits.click();
  await seededPatient(page).click();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const sheet = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'History' }) });
  await expect(sheet.getByRole('alert')).toContainText('could not be loaded');
  fail = false;
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await expect(sheet.getByText('Orders, removed')).toBeVisible();
  await expect(sheet.getByText('Repeat Hb')).toBeVisible();
  await expect(sheet.getByText('A9')).toBeVisible();
  await expect(sheet.getByText(/Dr Fake/)).toBeVisible();
  await sheet.getByRole('button', { name: 'Close history' }).click();
  await expect(sheet).toHaveCount(0);
});
