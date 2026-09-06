import { test, expect } from '@playwright/test';

test.describe('Service Learning Platform E2E', () => {
  test('Admin can login and view dashboard', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Login' })).toBeVisible();

    await page.fill('input[type="email"]', 'admin@christuniversity.in');
    await page.fill('input[type="password"]', 'password123');
    await page.click('button[type="submit"]');

    // Wait for redirect to admin dashboard
    await page.waitForURL('/admin/dashboard');
    await expect(page.getByText('Coordinator / Admin Dashboard')).toBeVisible();

    // Verify some data loaded
    await expect(page.getByText('Active Cycles')).toBeVisible();
  });

  test('Student can login and view team', async ({ page }) => {
    await page.goto('/login');
    await page.fill('input[type="email"]', 'student@christuniversity.in');
    await page.fill('input[type="password"]', 'password123');
    await page.click('button[type="submit"]');

    await page.waitForURL('/student/dashboard');
    await expect(page.getByText('Student Dashboard')).toBeVisible();
    await expect(page.getByText('My Team')).toBeVisible();
    // Verify isolated view (should not see Admin Actions)
    await expect(page.getByText('Coordinator / Admin Dashboard')).not.toBeVisible();
  });

  test('Faculty can login and view assigned teams', async ({ page }) => {
    await page.goto('/login');
    await page.fill('input[type="email"]', 'faculty@christuniversity.in');
    await page.fill('input[type="password"]', 'password123');
    await page.click('button[type="submit"]');

    await page.waitForURL('/faculty/dashboard');
    await expect(page.getByText('Faculty Dashboard')).toBeVisible();
    await expect(page.getByText('Assigned Teams')).toBeVisible();
  });

  test('Invalid credentials show error', async ({ page }) => {
    await page.goto('/login');
    await page.fill('input[type="email"]', 'student@christuniversity.in');
    await page.fill('input[type="password"]', 'wrongpassword');
    await page.click('button[type="submit"]');

    await expect(page.getByText('Invalid credentials')).toBeVisible();
  });
});
