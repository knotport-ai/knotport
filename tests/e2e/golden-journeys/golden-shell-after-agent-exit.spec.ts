import { test } from '../desktop/electron-fixtures/knotport-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  GOLDEN_STUB_EXIT_MARKER,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { waitForRestoredTerminalInputReady } from '../terminal/readiness/restored-terminal-input-readiness'
import { focusActiveTerminalInput, waitForActivePanePtyId } from '../terminal/input/terminal'
import { waitForTerminalOutput } from '../terminal/layout/terminal-pane-operations'
import { createTerminalTabFromMenu } from '../terminal/layout/terminal-tab-menu'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

// Split the marker so terminal input echo cannot impersonate successful shell execution.
function buildSplitMarkerEcho(prefix: string, suffix: string): { command: string; marker: string } {
  const command =
    process.platform === 'win32'
      ? `Write-Output ('${prefix}' + '${suffix}')`
      : `echo "${prefix}""${suffix}"`
  return { command, marker: `${prefix}${suffix}` }
}

test('opens a clean live shell after an agent exits', async ({ knotportPage }) => {
  await waitForSessionReady(knotportPage)
  await waitForActiveWorktree(knotportPage)
  await ensureTerminalVisible(knotportPage)
  await configureGoldenStubAgent(knotportPage)
  await launchGoldenStubAgentFromNewTab(knotportPage)

  await knotportPage.keyboard.type('exit')
  await knotportPage.keyboard.press('Enter')
  await waitForTerminalOutput(knotportPage, GOLDEN_STUB_EXIT_MARKER, 15_000)

  const tabsBeforeShell = await knotportPage.locator('[data-testid="sortable-tab"]').count()
  await createTerminalTabFromMenu(knotportPage)
  await expect(knotportPage.locator('[data-testid="sortable-tab"]')).toHaveCount(
    tabsBeforeShell + 1
  )
  const shellPtyId = await waitForActivePanePtyId(knotportPage)
  // A bound pane can precede transport readiness; wait or marker keystrokes may be dropped.
  expect(await waitForRestoredTerminalInputReady(knotportPage, shellPtyId)).toBe(true)

  const afterAgent = buildSplitMarkerEcho('after-', 'agent')
  await focusActiveTerminalInput(knotportPage)
  await knotportPage.keyboard.type(afterAgent.command)
  await knotportPage.keyboard.press('Enter')
  await waitForTerminalOutput(knotportPage, afterAgent.marker, 15_000)

  const afterShiftEnter = buildSplitMarkerEcho('after-shift-', 'enter')
  await knotportPage.keyboard.press('Shift+Enter')
  await knotportPage.keyboard.type(afterShiftEnter.command)
  await knotportPage.keyboard.press('Enter')
  await waitForTerminalOutput(knotportPage, afterShiftEnter.marker, 15_000)
  await expect(knotportPage.locator('[data-testid="sortable-tab"]')).toHaveCount(
    tabsBeforeShell + 1
  )
})
