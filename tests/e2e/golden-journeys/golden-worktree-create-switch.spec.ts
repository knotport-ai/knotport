import { removeWorktreeViaStore } from '../terminal/input/dead-terminal'
import { openSidebarWorkspaceComposer } from '../workspaces/sidebar/sidebar-project-dialog'
import { dismissSetupScriptPrompts } from '../workspaces/sidebar/sidebar-setup-prompt'
import type { Page } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/knotport-app'
import { expect } from '@stablyai/playwright-test'
import {
  ensureTerminalVisible,
  getActiveWorktreeId,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { createTerminalTabFromMenu } from '../terminal/layout/terminal-tab-menu'
import { waitForActivePanePtyId } from '../terminal/input/terminal'
import {
  execInTerminal,
  waitForActiveTerminalManager,
  waitForTerminalOutput
} from '../terminal/layout/terminal-pane-operations'
import { splitMarkerEchoCommand } from '../terminal/input/terminal-marker-echo-command'
import { waitForPtyShellEcho } from '../terminal/lifecycle/terminal-pty-readiness'

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function createWorkspace(page: Page, name: string): Promise<void> {
  await openSidebarWorkspaceComposer(page)
  const dialog = page.getByRole('dialog', { name: /Create (workspace|worktree)/i })
  await expect(dialog).toBeVisible()
  await dialog.getByPlaceholder(/Type a name/i).fill(name)
  await dialog.getByRole('button', { name: /Create (workspace|worktree)/i }).click()
  await expect(dialog).toBeHidden({ timeout: 20_000 })
}

async function switchWorkspaceViaJumpPalette(page: Page, worktreeId: string): Promise<void> {
  const query = await page.evaluate((id) => {
    const state = window.__store?.getState()
    const match = Object.values(state?.worktreesByRepo ?? {})
      .flat()
      .find((wt) => wt.id === id)
    if (!match) {
      throw new Error(`Worktree ${id} not found in store`)
    }
    return match.displayName || match.branch
  }, worktreeId)

  await page.evaluate(() => {
    window.__store?.getState().openModal('worktree-palette')
  })
  const palette = page.getByRole('dialog', { name: 'Jump to...' })
  await expect(palette).toBeVisible()
  await palette.getByRole('combobox').fill(query)
  const option = palette
    .getByRole('option', { name: new RegExp(escapeRegExp(query)) })
    .filter({ hasNotText: /Create/i })
    .first()
  await expect(option).toBeVisible({ timeout: 10_000 })
  await option.click()
}

test('creates a worktree, keeps its terminal isolated, and switches back @golden', async ({
  knotportPage
}) => {
  test.setTimeout(180_000)
  await waitForSessionReady(knotportPage)
  await dismissSetupScriptPrompts(knotportPage)
  const originalWorktreeId = await waitForActiveWorktree(knotportPage)
  await waitForActiveTerminalManager(knotportPage, 30_000)
  const parentPtyId = await waitForActivePanePtyId(knotportPage)
  const workspaceName = `golden-switch-${Date.now()}`
  let childWorktreeId: string | null = null

  try {
    await createWorkspace(knotportPage, workspaceName)
    await expect
      .poll(
        async () => {
          const current = await getActiveWorktreeId(knotportPage)
          return current && current !== originalWorktreeId ? current : null
        },
        { timeout: 30_000, message: 'new worktree did not become active' }
      )
      .not.toBeNull()
    childWorktreeId = await waitForActiveWorktree(knotportPage)
    // Why: the cleanup force-removes childWorktreeId, so it must never resolve to the original.
    expect(childWorktreeId).not.toBe(originalWorktreeId)

    await createTerminalTabFromMenu(knotportPage)
    await waitForActiveTerminalManager(knotportPage, 30_000)
    const childPtyId = await waitForActivePanePtyId(knotportPage)
    expect(childPtyId).not.toBe(parentPtyId)
    await waitForPtyShellEcho(knotportPage, childPtyId, 15_000)
    await execInTerminal(knotportPage, childPtyId, splitMarkerEchoCommand('worktree', '-b'))
    await waitForTerminalOutput(knotportPage, 'worktree-b')

    await switchWorkspaceViaJumpPalette(knotportPage, originalWorktreeId)
    await expect
      .poll(() => getActiveWorktreeId(knotportPage), {
        timeout: 20_000,
        message: 'store did not activate the original worktree after jump palette selection'
      })
      .toBe(originalWorktreeId)
    await ensureTerminalVisible(knotportPage)
    await waitForActiveTerminalManager(knotportPage, 30_000)
    expect(await waitForActivePanePtyId(knotportPage, 30_000)).toBe(parentPtyId)
  } finally {
    if (childWorktreeId) {
      if ((await getActiveWorktreeId(knotportPage).catch(() => null)) !== originalWorktreeId) {
        await knotportPage
          .evaluate((id) => window.__store?.getState().setActiveWorktree(id), originalWorktreeId)
          .catch(() => undefined)
      }
      await removeWorktreeViaStore(knotportPage, childWorktreeId)
    }
  }
})
