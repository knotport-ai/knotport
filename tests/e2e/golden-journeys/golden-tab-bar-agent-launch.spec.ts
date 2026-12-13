import type { Page } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/knotport-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  GOLDEN_STUB_READY_MARKER,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  getFirstWslDistro,
  removeWslGoldenStubAgent,
  stageWslGoldenStubAgent,
  useWslRuntimeForActiveProject
} from '../remote/wsl-hosts/wsl-golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import '../terminal/input/terminal'
import { getTerminalContent } from '../terminal/layout/terminal-pane-identity'
import { openNewTabMenu } from '../terminal/layout/terminal-tab-menu'
import type { BuiltInWindowsTerminalShell } from '../../../src/shared/shell/launch/windows-terminal-shell'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

const WINDOWS_SHELLS: readonly BuiltInWindowsTerminalShell[] = [
  'powershell.exe',
  'cmd.exe',
  'git-bash'
]

async function openWorkspaceTerminal(page: Page): Promise<void> {
  await waitForSessionReady(page)
  await waitForActiveWorktree(page)
  await ensureTerminalVisible(page)
}

test('tab-bar + menu launches a bot chat alongside terminal tabs with zero standalone workspace agent rows @tab-bar-agent-launch-golden', async ({
  knotportPage
}) => {
  await openWorkspaceTerminal(knotportPage)
  await configureGoldenStubAgent(knotportPage, { agent: 'codex' })
  await openNewTabMenu(knotportPage)

  const menu = knotportPage.getByRole('menu')
  await expect(menu.getByRole('button', { name: /New terminal/i }).first()).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /^New (Codex|Claude) chat$/i })).toHaveCount(0)

  const botItem = menu.getByRole('menuitem', { name: /^New chat with /i }).first()
  await expect(botItem).toBeVisible({ timeout: 15_000 })
  await botItem.click()
  await expect(knotportPage.locator('[data-composer-field]').first()).toBeVisible({
    timeout: 30_000
  })
})

// Suite-level skipping avoids launching Electron for each unsupported case.
test.describe('Windows runtimes', () => {
  test.skip(process.platform !== 'win32', 'Windows agent launch matrix is Windows-only')

  for (const shell of WINDOWS_SHELLS) {
    test(`tab-bar + menu launches an agent under ${shell} @tab-bar-agent-launch-golden`, async ({
      knotportPage
    }) => {
      await openWorkspaceTerminal(knotportPage)
      // Each shell family requires different launch-command quoting.
      await configureGoldenStubAgent(knotportPage, { agent: 'codex', windowsShell: shell })
      await launchGoldenStubAgentFromNewTab(knotportPage)

      expect(await getTerminalContent(knotportPage)).toContain(GOLDEN_STUB_READY_MARKER)
    })
  }

  test('tab-bar + menu launches an agent inside WSL @tab-bar-agent-launch-golden', async ({
    knotportPage
  }) => {
    await openWorkspaceTerminal(knotportPage)

    const distro = await getFirstWslDistro(knotportPage)
    test.skip(!distro, 'No WSL distro is available on this Windows host')
    const stage = stageWslGoldenStubAgent(distro!)
    test.skip(!stage, 'WSL distro would not accept the staged stub agent')

    try {
      // WSL must retarget both agent detection and the PTY.
      await useWslRuntimeForActiveProject(knotportPage, distro!)
      await configureGoldenStubAgent(knotportPage, { agent: 'codex' })
      await launchGoldenStubAgentFromNewTab(knotportPage)

      // The distro-only marker proves the agent ran in WSL.
      expect(await getTerminalContent(knotportPage)).toContain(GOLDEN_STUB_READY_MARKER)
    } finally {
      removeWslGoldenStubAgent(distro!, stage!)
    }
  })
})
