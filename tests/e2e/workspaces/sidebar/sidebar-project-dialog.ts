import { expect, type Page } from '@stablyai/playwright-test'

export async function openSidebarWorkspaceComposer(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__store?.getState().openModal('new-workspace-composer')
  })
  await expect(page.getByRole('dialog', { name: /Create (workspace|worktree)/i })).toBeVisible()
}

export async function openSidebarProjectMenu(page: Page): Promise<void> {
  await openSidebarWorkspaceComposer(page)
  const dialog = page.getByRole('dialog', { name: /Create (workspace|worktree)/i })
  await dialog.getByRole('button', { name: 'Add project', exact: true }).click()
  await expect(page.getByRole('menu', { name: 'Add project' })).toBeVisible()
}
