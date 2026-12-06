import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('run history: dry run writes nothing, apply records an error, retry fixes it', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Demo project')).toBeVisible();
  await page.getByTestId('reset-seed').click();
  await expect(page.getByTestId('flash')).toContainText('Mock store reset');
  await expect(page.getByTestId('run-row')).toHaveCount(0);

  // 1. Dry run: a change plan, no operations.
  await page.getByTestId('dry-run').click();
  await expect(page).toHaveURL(/\/runs\/run-001$/);
  await expect(page.getByRole('heading', { name: /run-001/ })).toContainText('planned');
  await expect(page.getByTestId('n-create')).toHaveText('7');
  await expect(page.getByTestId('n-archive')).toHaveText('5');
  await expect(page.getByText('Dry run: nothing was written to the store.')).toBeVisible();
  await expect(page.getByTestId('op-row')).toHaveCount(0);
  await expect(page.getByTestId('plan-row').first()).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/01-change-plan-dry-run.png', fullPage: false });

  // 2. Apply: one product fails (image 404 in the mock), the rest goes through.
  await page.goto('/');
  await page.getByTestId('apply').click();
  await expect(page).toHaveURL(/\/runs\/run-002$/);
  await expect(page.getByRole('heading', { name: /run-002/ })).toContainText('partial');
  await expect(page.getByTestId('result')).toContainText('26 of 27 operations succeeded');
  await expect(page.getByTestId('errors')).toContainText('1 operation(s) failed');
  await expect(page.locator('[data-testid=op-row][data-status=error]')).toContainText('returned 404');
  await page.mouse.wheel(0, 150);
  await page.screenshot({ path: 'docs/screenshots/03-run-with-error-and-retry.png', fullPage: false });

  // 3. Retry only the failed product.
  await page.getByTestId('retry').click();
  await expect(page).toHaveURL(/\/runs\/run-003$/);
  await expect(page.getByRole('heading', { name: /run-003/ })).toContainText('success');
  await expect(page.getByTestId('op-row')).toHaveCount(1);
  await expect(page.getByText('Retry of run-002')).toBeVisible();

  // 4. A third apply finds nothing to do (idempotent), and a dry run agrees.
  await page.goto('/');
  await page.getByTestId('apply').click();
  await expect(page.getByRole('heading', { name: /run-004/ })).toContainText('nothing-to-do');
  await expect(page.getByTestId('op-row')).toHaveCount(0);
  await expect(page.getByTestId('n-create')).toHaveText('0');

  // 5. History page lists all four runs, newest first.
  await page.goto('/');
  await expect(page.getByTestId('run-row')).toHaveCount(4);
  await expect(page.getByTestId('run-row').first()).toContainText('run-004');
  await expect(page.getByTestId('run-row').nth(2)).toContainText('partial');
  await page.screenshot({ path: 'docs/screenshots/02-run-history.png', fullPage: false });
});
