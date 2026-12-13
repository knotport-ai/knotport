import { expect, type Page } from '@stablyai/playwright-test'

export async function waitForOnboardingDefaultAgentStep(page: Page): Promise<void> {
  await expect(
    page.getByRole('heading', { name: 'Pick your default agent', exact: true })
  ).toBeVisible({ timeout: 30_000 })
}
