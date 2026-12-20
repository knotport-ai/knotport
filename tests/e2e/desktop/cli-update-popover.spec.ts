import { expect, type Locator, type Page } from '@stablyai/playwright-test'
import type {
  AgentCliUpdate,
  AgentCliUpdateAgent
} from '../../../src/shared/agent-launch/installation/agent-cli-update'
import { test } from './electron-fixtures/knotport-app'

const CLAUDE_UPDATE: AgentCliUpdate = {
  agent: 'claude',
  installedVersion: '2.1.345',
  latestVersion: '2.1.352',
  command: 'brew upgrade --cask claude-code',
  runnable: false
}

async function showUpdates(page: Page, updates: AgentCliUpdate[]): Promise<Locator> {
  await page.evaluate((offers) => {
    // Display example offers without probing installed CLIs or querying release servers.
    window.__store!.setState({
      checkAgentCliUpdates: async () => {},
      checkAgentCliUpdatesOnOpen: async () => {},
      agentCliUpdates: new Map([['', { updates: offers, runs: {} }]])
    })
  }, updates)
  await page.locator('[data-status-bar-attention]').click()
  const popover = page.getByRole('dialog', { name: 'Agents and updates' })
  await expect(popover.getByText('CLIs', { exact: true })).toBeVisible()
  return popover
}

async function expectNoOverflow(popover: Locator): Promise<void> {
  await expect
    .poll(() =>
      popover.evaluate((element) => {
        const { left, right } = element.getBoundingClientRect()
        const inset = ({ left: itemLeft, right: itemRight }: DOMRect) =>
          itemLeft - left >= 10 && right - itemRight >= 10
        const actions = Array.from(element.querySelectorAll('button'))
        const text = Array.from(element.querySelectorAll('code, [dir="ltr"]'))
        return (
          left >= 0 &&
          right <= window.innerWidth &&
          element.scrollWidth <= element.clientWidth &&
          actions.every((button) => inset(button.getBoundingClientRect())) &&
          text.every((segment) => {
            const range = document.createRange()
            range.selectNodeContents(segment)
            return Array.from(range.getClientRects()).every(inset)
          })
        )
      })
    )
    .toBe(true)
}

test('keeps the CLI identities and actions visible across themes and window sizes', async ({
  knotportPage: page
}) => {
  await page.setViewportSize({ width: 600, height: 650 })
  await page.evaluate(() => window.__store!.getState().updateSettings({ theme: 'light' }))
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  const popover = await showUpdates(page, [CLAUDE_UPDATE])
  const claudeIcon = popover.locator('svg:has(path[fill="#D97757"])')
  await expect(popover.getByText('Claude Code', { exact: true })).toBeVisible()
  await expect(claudeIcon).toBeVisible()
  expect((await claudeIcon.boundingBox())?.width).toBeGreaterThanOrEqual(13)
  await expect(popover.getByText('2.1.345 → 2.1.352', { exact: true })).toBeVisible()
  await expect(popover.getByText(CLAUDE_UPDATE.command, { exact: true })).toBeVisible()
  await expect(popover.getByRole('button', { name: 'Run in terminal, Claude Code' })).toBeVisible()
  await expect(popover.getByRole('button', { name: 'Copy, Claude Code' })).toBeVisible()
  await expectNoOverflow(popover)

  await page.evaluate(() => window.__store!.getState().updateSettings({ theme: 'dark' }))
  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  await expect(claudeIcon).toBeVisible()
  await expectNoOverflow(popover)

  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1100, height: 720 })
  const multiple = await showUpdates(page, [
    CLAUDE_UPDATE,
    {
      agent: 'codex',
      installedVersion: `0.140.0-beta.${'1234567890'.repeat(5)}`,
      latestVersion: '0.170.0',
      command: 'codex update',
      runnable: true
    },
    {
      // Simulate an offer from a newer host that this client's run RPC cannot accept.
      agent: 'example-cli' as AgentCliUpdateAgent,
      installedVersion: '1.2.0',
      latestVersion: '1.3.0',
      command: `npm install -g @example/${'very-long-package-name-'.repeat(5)}cli`,
      runnable: true
    }
  ])
  await expect(multiple.getByText('Claude Code', { exact: true })).toBeVisible()
  await expect(multiple.getByText('Codex CLI', { exact: true })).toBeVisible()
  await expect(multiple.getByText('example-cli', { exact: true })).toBeVisible()
  await expect(multiple.locator('svg text').filter({ hasText: '?' })).toBeVisible()
  await expect(multiple.getByRole('button', { name: 'Update, Codex CLI' })).toBeVisible()
  await expect(multiple.getByRole('button', { name: 'Copy, example-cli' })).toBeVisible()
  await expect(multiple.getByRole('button', { name: 'Update all' })).toHaveCount(0)
  await expectNoOverflow(multiple)
  await page.setViewportSize({ width: 600, height: 650 })
  await expectNoOverflow(multiple)
})
