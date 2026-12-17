import { test, expect } from '@playwright/test';
import { APP, USERS, resetAccountState, uiLogin } from './support/fixtures';

/**
 * Bulk team setup grid: one row per team with Member 1..N columns, a template download that round-trips through the
 * Excel upload, and the "Batch details" dialog that picks one faculty and one group for the whole batch.
 */
const stamp = Date.now();
test.beforeEach(async ({ page }) => {
  await resetAccountState();
  await uiLogin(page, USERS.admin.email);
  await page.waitForURL(/admin\/dashboard/);
  await page.goto(`${APP}/admin/teams/create`);
  await expect(page.getByLabel('Row 1 Team', { exact: true })).toBeVisible();
});

test('the grid has member columns and no per-row faculty, class or group', async ({ page }) => {
  await expect(page.getByLabel('Row 1 Member 1 Register no')).toBeVisible();
  await expect(page.getByLabel('Row 1 Member 1 Email')).toBeVisible();
  await expect(page.getByLabel('Row 1 Class')).toHaveCount(0);
  await expect(page.getByLabel('Row 1 Faculty email')).toHaveCount(0);
});

test('the template downloads and uploads back into the grid', async ({ page }, testInfo) => {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download template' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('bulk-teams-template.xlsx');
  const path = testInfo.outputPath('bulk-teams-template.xlsx');
  await file.saveAs(path);
  await page.getByLabel('Upload Excel or CSV file').setInputFiles(path);
  await expect(page.getByLabel('Row 1 Team', { exact: true })).not.toHaveValue('');
  await expect(page.getByLabel('Row 1 Member 1 Register no')).not.toHaveValue('');
});

test('a csv upload fills the grid and a bad header is refused', async ({ page }) => {
  const input = page.getByLabel('Upload Excel or CSV file');
  await input.setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Email\na,b\n') });
  await expect(page.getByText(/“Team”/)).toBeVisible();
  await input.setInputFiles({
    name: 'teams.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`Team,Member 1 Register no,Member 1 Name\nCsv Team ${stamp},CSV-${stamp}-1,Csv One\n`),
  });
  await expect(page.getByLabel('Row 1 Team', { exact: true })).toHaveValue(`Csv Team ${stamp}`);
  await expect(page.getByLabel('Row 1 Member 1 Name')).toHaveValue('Csv One');
});

test('preview asks for one faculty and one group in a dialog, and creating needs a preview first', async ({ page }) => {
  await expect(page.getByRole('button', { name: 'Create teams' })).toBeDisabled();
  await page.getByLabel('Service learning cycle').selectOption({ index: 1 });
  await page.getByLabel('Row 1 Team', { exact: true }).fill(`Grid Team ${stamp}`);
  await page.getByLabel('Row 1 Member 1 Register no').fill(`GRID-${stamp}-1`);
  await page.getByLabel('Row 1 Member 1 Name').fill('Grid One');
  await page.getByLabel('Row 1 Member 1 Email').fill(`grid1-${stamp}@e2e.test`);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Batch details' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Preview teams' }).click();
  await expect(dialog.getByText('Choose a faculty.')).toBeVisible();
  await expect(dialog.getByText('Choose a group.')).toBeVisible();

  await dialog.getByLabel('Faculty').selectOption({ label: 'Create new faculty...' });
  await dialog.getByLabel('Faculty email').fill(`grid-fac-${stamp}@e2e.test`);
  await dialog.getByLabel('Faculty name').fill('Grid Faculty');
  await dialog.getByLabel('Group').selectOption({ label: 'Create new group...' });
  await dialog.getByLabel('Class name').fill('3BCA A');
  await dialog.getByLabel('Group name').fill(`Grid ${stamp}`);
  await dialog.getByRole('button', { name: 'Preview teams' }).click();

  await expect(dialog).toBeHidden();
  // A preview writes nothing; creating is now allowed.
  await expect(page.getByRole('button', { name: 'Create teams' })).toBeEnabled();
});
