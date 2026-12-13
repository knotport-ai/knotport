// Require deliberately slept workspaces to stay cold in both renderer PTYs and host state (#10205).
import type { Locator, Page } from '@stablyai/playwright-test'
import { expect } from '@stablyai/playwright-test'
import { ensureTerminalVisible } from './store'
import { waitForActivePanePtyId, waitForActiveTerminalManager } from './terminal'
import { dismissSetupScriptPrompts } from './sidebar-setup-prompt'

export type WorkspaceSample = {
  livePtyCount: number
  tabCount: number
  tabIds: string[]
  mountedTabIds: string[]
  tabPtyHints: (string | null)[]
}

export function rowLocator(page: Page, worktreeId: string): Locator {
  return page
    .locator(
      `[data-worktree-sidebar] [role="option"][data-worktree-id=${JSON.stringify(worktreeId)}]`
    )
    .first()
}

export async function readWorkspaceSample(
  page: Page,
  worktreeId: string
): Promise<WorkspaceSample> {
  return page.evaluate((id) => {
    const state = window.__store?.getState()
    if (!state) {
      throw new Error('window.__store is not available')
    }
    const tabs = state.tabsByWorktree[id] ?? []
    const tabIds = new Set(tabs.map((tab) => tab.id))
    const managers = window.__paneManagers
    return {
      livePtyCount: tabs.reduce(
        (count, tab) => count + (state.ptyIdsByTabId[tab.id]?.length ?? 0),
        0
      ),
      tabCount: tabs.length,
      tabIds: tabs.map((tab) => tab.id),
      mountedTabIds: managers
        ? Array.from(managers.keys()).filter((tabId) => tabIds.has(tabId))
        : [],
      tabPtyHints: tabs.map((tab) => tab.ptyId ?? null)
    }
  }, worktreeId)
}

/** Host-side truth: a revived workspace shows a freshly created live session here. */
export async function readHostLiveTerminalCount(page: Page, worktreeId: string): Promise<number> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: restored layout-owner e2e; the value is read from the app under test and the assertion that follows checks its shape.
  return (await page.evaluate(async (id) => {
    const result = await window.api.runtime.call({
      method: 'terminal.list',
      params: { worktree: `id:${id}`, requireFreshPtyLiveness: true }
    })
    if (!result.ok) {
      throw new Error(result.error.message)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: restored layout-owner e2e; the value is read from the app under test and the assertion that follows checks its shape.
    return (result.result as { totalCount: number }).totalCount
  }, worktreeId)) as number
}

/** Connect-verdict lines (REATTACH / ATTACH / FRESH SPAWN / SKIP SPAWN) for one workspace. */
export async function readConnectDiagnostics(page: Page, worktreeId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const state = window.__store?.getState()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: restored layout-owner e2e; the value is read from the app under test and the assertion that follows checks its shape.
    const target = globalThis as unknown as Record<string, unknown>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: restored layout-owner e2e; the value is read from the app under test and the assertion that follows checks its shape.
    const diag = (target.__ptyConnectDiag as string[] | undefined) ?? []
    const tabIds = new Set((state?.tabsByWorktree[id] ?? []).map((tab) => tab.id))
    // Pane ids restart per worktree; attribute verdicts using the latest connect line for that pane.
    const tabByPaneId = new Map<string, string>()
    const owned: string[] = []
    for (const line of diag) {
      const connect = /^pane=(\d+) tab=(\S+) /.exec(line)
      if (connect) {
        tabByPaneId.set(connect[1], connect[2])
        if (tabIds.has(connect[2])) {
          owned.push(line)
        }
        continue
      }
      const verdict = /^pane=(\d+) ->/.exec(line)
      if (verdict) {
        const tabId = tabByPaneId.get(verdict[1])
        if (tabId && tabIds.has(tabId)) {
          owned.push(line)
        }
      }
    }
    return owned
  }, worktreeId)
}

export async function giveWorkspaceALivePty(page: Page, worktreeId: string): Promise<string> {
  await page.evaluate((id) => {
    window.__store?.getState().setActiveWorktree(id)
  }, worktreeId)
  await ensureTerminalVisible(page)
  await waitForActiveTerminalManager(page, 30_000)
  return waitForActivePanePtyId(page, 30_000)
}

/** The shipping sleep path: open Cmd+K and run "Sleep workspace". */
export async function sleepWorkspaceViaSidebar(page: Page, worktreeId: string): Promise<void> {
  await dismissSetupScriptPrompts(page)
  await page.evaluate((id) => {
    const state = window.__store?.getState()
    if (state && state.activeWorktreeId !== id) {
      state.setActiveWorktree(id)
    }
    state?.openModal('worktree-palette')
  }, worktreeId)
  const palette = page.getByRole('dialog', { name: 'Jump to...' })
  await expect(palette).toBeVisible()
  await palette.getByRole('combobox').fill('Sleep workspace')
  const sleepOption = palette.getByRole('option', { name: /Sleep workspace/i }).first()
  await expect(sleepOption).toBeVisible()
  await sleepOption.click()
}

export async function activateWorkspaceByClick(page: Page, worktreeId: string): Promise<void> {
  await dismissSetupScriptPrompts(page)
  const query = await page.evaluate((id) => {
    const state = window.__store?.getState()
    const match = Object.values(state?.worktreesByRepo ?? {})
      .flat()
      .find((wt) => wt.id === id)
    return match ? match.displayName || match.branch : null
  }, worktreeId)
  if (query) {
    await page.evaluate(() => {
      window.__store?.getState().openModal('worktree-palette')
    })
    const palette = page.getByRole('dialog', { name: 'Jump to...' })
    await expect(palette).toBeVisible()
    await palette.getByRole('combobox').fill(query)
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const option = palette
      .getByRole('option', { name: new RegExp(escaped) })
      .filter({ hasNotText: /Create/i })
      .first()
    await expect(option).toBeVisible()
    await option.click()
  } else {
    await page.evaluate((id) => {
      window.__store?.getState().setActiveWorktree(id)
    }, worktreeId)
  }
  await expect
    .poll(() => page.evaluate(() => window.__store?.getState().activeWorktreeId ?? null), {
      timeout: 10_000,
      message: `jump palette selection did not activate ${worktreeId}`
    })
    .toBe(worktreeId)
}
