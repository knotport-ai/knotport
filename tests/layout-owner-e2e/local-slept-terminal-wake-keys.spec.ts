/**
 * Keys typed into a slept local terminal while it wakes reach the woken shell once, in order.
 * The sidebar sleeps the workspace; opening it again and typing at once is the wake.
 */
import { expect, test } from './helpers/knotport-app'
import { waitForActiveWorktree, waitForSessionReady } from './helpers/store'
import { focusActiveTerminalInput } from './helpers/terminal'

test('keys typed while a slept local terminal wakes reach its shell', async ({
  knotportPage: page
}) => {
  await waitForSessionReady(page)
  const worktreeId = await waitForActiveWorktree(page)
  await page.evaluate(() => window.__store!.getState().setActiveView('terminal'))
  const activeTab = (): Promise<string | null> =>
    page.evaluate(() => {
      const s = window.__store!.getState()
      return s.activeTabIdByWorktree?.[s.activeWorktreeId ?? ''] ?? s.activeTabId ?? null
    })
  const paneText = (tabId: string): Promise<string> =>
    page.evaluate(
      (id) => window.__paneManagers?.get(id)?.getPanes?.()[0]?.serializeAddon?.serialize?.() ?? '',
      tabId
    )
  const livePty = (tabId: string): Promise<string | null> =>
    page.evaluate(
      (id) => window.__paneManagers?.get(id)?.getPanes?.()[0]?.container.dataset.ptyId || null,
      tabId
    )
  let tabId = ''
  await expect
    .poll(async () => (tabId = (await activeTab()) ?? ''), { timeout: 60_000 })
    .not.toBe('')
  await expect.poll(() => livePty(tabId), { timeout: 60_000 }).not.toBeNull()

  await page.evaluate((id) => {
    const s = window.__store!.getState()
    if (s.activeWorktreeId !== id) {
      s.setActiveWorktree(id)
    }
    s.openModal('worktree-palette')
  }, worktreeId)
  const palette = page.getByRole('dialog', { name: 'Jump to...' })
  await expect(palette).toBeVisible()
  await palette.getByRole('combobox').fill('Sleep workspace')
  await palette
    .getByRole('option', { name: /Sleep workspace/i })
    .first()
    .click()
  await expect
    .poll(
      () =>
        page.evaluate((id) => (window.__store!.getState().ptyIdsByTabId[id] ?? []).length, tabId),
      { timeout: 30_000, message: 'the terminal never slept' }
    )
    .toBe(0)

  await page.evaluate((id) => {
    const s = window.__store!.getState()
    s.setActiveView('terminal')
    s.setActiveWorktree(id)
  }, worktreeId)
  await expect
    .poll(() => page.evaluate((id) => window.__paneManagers?.has(id) ?? false, tabId), {
      timeout: 30_000
    })
    .toBe(true)
  await focusActiveTerminalInput(page)
  await page.keyboard.type("echo LOCAL''_WOKE")
  await page.keyboard.press('Enter')
  await expect
    .poll(() => paneText(tabId), { timeout: 60_000, message: 'the woken shell never answered' })
    .toContain('LOCAL_WOKE')
})
