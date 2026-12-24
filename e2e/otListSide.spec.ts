/**
 * e2e/otListSide.spec.ts — the side of operation on the OT list (audit F10).
 *
 * A left fracture used to reach the list, and the printed list, with no side.
 * E2E Patient Three has a left fracture on record.
 */
import { test, expect, type Page } from '@playwright/test';
import { signIn } from './helpers';

const NAME = 'E2E Patient Three';
const row = (page: Page) => page.locator('tr', { has: page.locator('input[value="TEST-E2E-003"]') });

async function openList(page: Page) {
  await page.goto('/#/otlist');
  await expect(page.getByRole('heading', { name: 'OT List Management' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Loading OT list…')).toHaveCount(0);
}

test('a left fracture: the blank side stops printing, is chosen, saved and printed', async ({ page }) => {
  page.on('dialog', d => void d.accept());
  await page.addInitScript(() => {
    try { localStorage.setItem('mediward_pwa_dismissed', String(Date.now())); } catch { /* private mode */ }
  });
  await signIn(page);
  await openList(page);
  // Left over from a run that stopped halfway.
  await page.getByRole('button', { name: 'Clear List' }).click();

  const add = page.getByRole('button', { name: `Add ${NAME} to current list` }).filter({ visible: true }).first();
  const pending = page.getByRole('button', { name: /^Pending \(/ });
  if (await pending.isVisible()) await pending.click();
  const inserted = page.waitForResponse(r => r.url().includes('/rest/v1/ot_list_entries') && r.request().method() === 'POST' && r.ok());
  await add.click();
  await inserted;
  if (await pending.count()) await page.mouse.click(10, 10); // closes the phone's drawer
  await expect(row(page)).toBeVisible();

  await page.getByRole('button', { name: 'Export PDF' }).click();
  const missing = page.getByRole('dialog', { name: 'Side of operation missing' });
  await expect(missing).toContainText(NAME);
  await expect(missing.getByRole('button', { name: 'Print anyway' })).toHaveCount(0);
  await missing.getByRole('button', { name: 'Go back to the list' }).click();
  await expect(missing).toBeHidden();

  const saved = page.waitForResponse(r => r.url().includes('/rest/v1/ot_list_entries') && r.request().method() === 'PATCH' && r.ok());
  await page.getByRole('button', { name: /Fracture record: Left/ }).click();
  await saved;

  // Still there for the next person who opens the list.
  await page.reload();
  await openList(page);
  await expect(row(page).getByRole('button', { name: 'Left', exact: true })).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PDF' }).click();
  expect((await download).suggestedFilename()).toMatch(/OT_List_.*\.pdf$/);

  // The other side: warned on the row, and asked before printing.
  await row(page).getByRole('button', { name: 'Left', exact: true }).click();
  await page.getByRole('option', { name: 'Right' }).click();
  await expect(row(page).getByText('Fracture record says left')).toBeVisible();
  await page.getByRole('button', { name: 'Export PDF' }).click();
  const differs = page.getByRole('dialog', { name: 'Check the side of operation' });
  await expect(differs).toContainText('Right chosen. Fracture record says left.');
  await differs.getByRole('button', { name: 'Go back to the list' }).click();

  const removed = page.waitForResponse(r => r.url().includes('/rest/v1/ot_list_entries') && r.request().method() === 'DELETE' && r.ok());
  await page.getByRole('button', { name: 'Clear List' }).click();
  await removed;
});
