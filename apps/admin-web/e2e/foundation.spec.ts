import { expect, test } from '@playwright/test';

test('Admin Web Foundation loads in Arabic RTL and switches to English LTR', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByText('لوحة إدارة بسيطة').first()).toBeVisible();

  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByText('BASYTA Admin Dashboard').first()).toBeVisible();
});
