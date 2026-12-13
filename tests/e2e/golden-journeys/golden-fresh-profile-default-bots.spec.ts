import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@stablyai/playwright-test'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/knotport-app'
import { waitForOnboardingDefaultAgentStep } from '../desktop/renderer-probes/onboarding-navigation'
import { waitForSessionReady } from '../desktop/renderer-probes/store'
import { configureGoldenStubAgent, getGoldenStubAgentLaunchEnv } from './golden-stub-agent'

test.use({
  dismissOnboarding: false,
  seedTestRepo: false,
  launchEnv: getGoldenStubAgentLaunchEnv(),
  screenshot: 'off',
  trace: { mode: 'retain-on-failure', screenshots: false, snapshots: false }
})

async function completeOnboardingInChineseOnFinalStep(page: Page): Promise<void> {
  const footer = page.locator('[data-onboarding-modal] footer')
  const heading = page.locator('[data-onboarding-modal]').getByRole('heading').first()
  for (let step = 0; step < 5; step += 1) {
    const title = await heading.innerText()
    if (/Set up notifications/i.test(title)) {
      // Switch the UI language before onboarding closes so default bots are provisioned under Chinese.
      await page.evaluate(() => window.__store!.getState().updateSettings({ uiLanguage: 'zh' }))
      await footer.locator('button').last().click()
      break
    }
    await footer.getByRole('button', { name: /^Continue\b/ }).click()
    await expect(heading).not.toHaveText(title)
  }
  await expect(page.locator('[data-onboarding-overlay]')).toHaveCount(0)
}

test('a fresh profile gets the two default bots in English on the agent picked in onboarding, with no empty Bots card first @golden', async ({
  electronApp,
  knotportPage
}) => {
  await waitForSessionReady(knotportPage)
  // The empty Bots card must never show before the default bots arrive, not even for a frame.
  await knotportPage.evaluate(() => {
    const note = () => {
      if (document.querySelector('[data-bots-empty-card]')) {
        document.body.dataset.botsEmptyCardSeen = 'true'
      }
    }
    new MutationObserver(note).observe(document.body, { childList: true, subtree: true })
    note()
  })
  await waitForOnboardingDefaultAgentStep(knotportPage)
  await configureGoldenStubAgent(knotportPage)
  await knotportPage
    .locator('[data-onboarding-modal]')
    .getByRole('button', { name: /^Codex\b/ })
    .click()
  await completeOnboardingInChineseOnFinalStep(knotportPage)
  expect(
    await knotportPage.evaluate(async () => (await window.api.settings.get()).uiLanguage)
  ).toBe('zh')

  const list = knotportPage.locator('[data-bot-sidebar-list="bots"]')
  await expect(list.getByText('Ask me anything', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(list.getByText('Remember anything', { exact: true })).toBeVisible()
  await expect(knotportPage.locator('[data-sidebar-section-id="projects"]')).toHaveCount(0)

  const rowHeights = await list
    .locator('[data-worktree-card-surface]')
    .evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().height)))
  for (const height of rowHeights) {
    expect(height).toBeGreaterThanOrEqual(32)
    expect(height).toBeLessThanOrEqual(36)
  }

  const listed = await list.innerText()
  expect(listed.indexOf('Ask me anything')).toBeLessThan(listed.indexOf('Remember anything'))
  expect(await knotportPage.evaluate(() => document.body.dataset.botsEmptyCardSeen)).toBeUndefined()

  // A temporary profile keeps bot homes under its own data folder.
  const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  for (const folder of ['ask-me-anything', 'remember-anything']) {
    const home = JSON.parse(readFileSync(path.join(userData, 'bots', folder, 'bot.json'), 'utf8'))
    expect(home.agent).toBe('codex')
  }

  await list.getByText('Remember anything', { exact: true }).click()
  await expect(knotportPage.locator('[data-composer-field]').first()).toBeVisible({
    timeout: 30_000
  })
})
