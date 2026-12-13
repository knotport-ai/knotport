import { expect, type Page } from '@stablyai/playwright-test'

export async function waitForOnboardingDefaultAgentStep(page: Page): Promise<void> {
  await expect(
    page.getByRole('heading', { name: 'Pick your default agent', exact: true })
  ).toBeVisible({ timeout: 30_000 })
}

export async function openSetupFromQuickTips(page: Page): Promise<void> {
  await expect(page.locator('[data-onboarding-modal]')).toHaveCount(0)
  await page.evaluate(() => {
    window.__store!.getState().openModal('setup-guide', { telemetrySource: 'help_menu' })
  })
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Set up Knotport', exact: true })
    .click()
  await waitForOnboardingDefaultAgentStep(page)
}
