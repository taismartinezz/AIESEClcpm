import { expect, test } from '@playwright/test';
import { setupAuthMocks } from './helpers/mocks';

for (const role of ['president', 'member'] as const) {
  test(`${role} onboarding finishes without a check-in step`, async ({ page }) => {
    await setupAuthMocks(page, role);
    await page.goto('/onboarding');
    await page.getByText(role === 'president' ? 'Create a Local Committee' : 'Join an LC', { exact: true }).click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    if (role === 'president') {
      await page.getByPlaceholder('e.g. AIESEC in Lisbon').fill('AIESEC in Permission Test');
      await page.getByPlaceholder('Full name').fill('Test President');
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(page.getByText('Your time zone', { exact: true })).toBeVisible();
      // No invite step: the team joins with EXPA.
      await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '4');
      await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '4');
      await expect(page.getByText(/Your team joins with Continue with EXPA/)).toBeVisible();
      await expect(page.getByText(/Team wellbeing check-ins|A quick preview of what to expect|Try it out/)).toHaveCount(0);
      await page.getByRole('button', { name: 'Create my LC' }).click();
      await expect(page.getByRole('heading', { name: /Team wellbeing check-ins|Check-ins/, exact: true })).toHaveCount(0);
      await expect(page).not.toHaveURL(/\/checkin/);
    } else {
      // No invite code: members join with EXPA.
      await expect(page.getByText('Join your LC with EXPA', { exact: true })).toBeVisible();
      await expect(page.getByPlaceholder('e.g. CANOPY-XXXX')).toHaveCount(0);
      await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
      await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '3');
      await expect(page.getByRole('button', { name: 'Continue with EXPA' })).toBeVisible();
    }
  });
}
