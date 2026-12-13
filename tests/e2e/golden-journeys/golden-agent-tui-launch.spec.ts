import { test } from '../desktop/electron-fixtures/knotport-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { focusActiveTerminalInput } from '../terminal/input/terminal'
import { getTerminalContent } from '../terminal/layout/terminal-pane-identity'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

test('launches an agent TUI with a live multiline composer', async ({ knotportPage }) => {
  await waitForSessionReady(knotportPage)
  await waitForActiveWorktree(knotportPage)
  await ensureTerminalVisible(knotportPage)
  await configureGoldenStubAgent(knotportPage)
  await launchGoldenStubAgentFromNewTab(knotportPage)

  const activeTab = knotportPage.locator('[data-testid="sortable-tab"][data-active="true"]')
  await expect(activeTab).toHaveAttribute('data-tab-title', /Codex|Golden Stub Agent/i)

  await focusActiveTerminalInput(knotportPage)
  await knotportPage.keyboard.type('hello from e2e')
  await knotportPage.keyboard.press('Shift+Enter')
  await knotportPage.keyboard.type('second line')

  await expect
    .poll(() => getTerminalContent(knotportPage), { timeout: 10_000 })
    .toContain('> hello from e2e\r\n  second line')
  expect(await getTerminalContent(knotportPage)).not.toContain('GOLDEN_STUB_AGENT_SUBMITTED')
})
