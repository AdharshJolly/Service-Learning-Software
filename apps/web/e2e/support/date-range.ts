import { expect, type Locator, type Page } from '@playwright/test';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A day in the month the picker opens on (the current month), by day number. */
function dayButton(page: Page, day: number) {
  const now = new Date();
  return page.getByRole('button', { name: new RegExp(`${MONTHS[now.getMonth()]} ${day}(st|nd|rd|th),`) });
}

/**
 * Drives a DateRangePicker the way an administrator does: open the trigger by its label, click the first and
 * last day in the calendar, then Apply. Days are in the month the picker opens on (the current month).
 */
export async function pickRange(page: Page, scope: Locator, label: string, firstDay: number, lastDay: number) {
  await scope.getByLabel(label).click();
  const popup = page.getByRole('dialog', { name: 'Choose a date range' });
  await expect(popup).toBeVisible();
  await dayButton(page, firstDay).click();
  await dayButton(page, lastDay).click();
  await popup.getByRole('button', { name: 'Apply' }).click();
  await expect(popup).toBeHidden();
}
