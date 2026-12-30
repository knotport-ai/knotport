// A project's sparse checkout presets in Settings while their first read is out, answers or is refused:
// the placeholder is the shape of the sentence an empty answer brings, a refused read is said once in its
// own row with no raw error, and Try again keeps that row in place, busy, until the read answers.
import { expect, test, type Page } from '@playwright/test'
import { openDesktop } from './click-geometry'
import { deferApi } from './deferred-api'
import { refuseApi } from './refused-api'

const LIST = 'sparsePresets.list'
const EMPTY = 'No sparse presets saved for this repository.'
const FAILED = 'Couldn’t load sparse presets'
/** A Settings group in the main window at its narrowest, 600px, and as wide as the column lets it be. */
const WIDTHS = [252, 400, 704]

/** Where the line below sits at each width, as the page draws the section that wide. */
const belowAt = (page: Page) =>
  page.evaluate((all) => {
    const section = document.querySelector<HTMLElement>('[data-page]')
    const below = document.querySelector('[data-below]')
    if (!section || !below) {
      throw new Error('The page or the line below is missing')
    }
    const tops = all.map((width) => {
      section.style.width = `${width}px`
      return below.getBoundingClientRect().y
    })
    section.style.width = ''
    return tops
  }, WIDTHS)

const sameTops = (tops: number[], before: number[], step: string) =>
  expect(
    WIDTHS.filter((_, index) => Math.abs(tops[index]! - before[index]!) > 0.5),
    `${step}: widths where the line below moved`
  ).toEqual([])

test('no saved presets land where the placeholder stood', async ({ page }) => {
  const section = page.locator('[data-page]')
  await openDesktop(page, 'settings/repository/worktrees/SparsePresetSettingsSection:none', 'light')
  const held = await deferApi(page, LIST)
  await page.locator('[data-open-page]').click()
  await held.untilCalled()
  await expect(section.getByRole('status', { name: 'Loading sparse presets...' })).toBeVisible()
  await expect(section.locator('[data-slot="skeleton-text"]')).toHaveText(EMPTY)
  const loading = await belowAt(page)
  await held.release()
  await expect(section.getByText(EMPTY, { exact: true })).toBeVisible()
  await sameTops(await belowAt(page), loading, 'no presets')
})

test('a refused first read is said once in its row, and Try again keeps the row in place until it answers', async ({
  page
}) => {
  const section = page.locator('[data-page]')
  const row = section
    .locator('[data-empty-state]')
    .filter({ has: page.getByText(FAILED, { exact: true }) })
  const retry = row.getByRole('button', { name: 'Try again' })
  await openDesktop(page, 'settings/repository/worktrees/SparsePresetSettingsSection:none', 'light')
  const first = await refuseApi(page, [LIST])
  await page.locator('[data-open-page]').click()
  await first.untilCalled()
  await first.refuse()
  await expect(row).toBeVisible()
  // The row says it; the alert above, which carries what fails after the presets are in, stays shut.
  await expect(section.getByRole('alert')).toHaveCount(0)
  await expect(section).not.toContainText('service busy', { useInnerText: true })
  const failed = await belowAt(page)

  const again = await refuseApi(page, [LIST])
  await retry.click()
  await again.untilCalled()
  await expect(retry).toHaveAttribute('aria-busy', 'true')
  await expect(row).toBeVisible()
  await expect(section.locator('[data-slot="skeleton-text"]')).toHaveCount(0)
  await sameTops(await belowAt(page), failed, 'reading again')
  await again.refuse()
  await expect(retry).toBeEnabled()
  await expect(retry).not.toHaveAttribute('aria-busy', 'true')
  await expect(section.getByRole('alert')).toHaveCount(0)
  await sameTops(await belowAt(page), failed, 'refused again')
  expect(await again.calls()).toBe(1)

  await retry.click()
  await expect(section.getByText(EMPTY, { exact: true })).toBeVisible()
  await expect(row).toHaveCount(0)
})

test('a refused delete still says so above the presets', async ({ page }) => {
  const section = page.locator('[data-page]')
  await openDesktop(page, 'settings/repository/worktrees/SparsePresetSettingsSection:two', 'light')
  await page.locator('[data-open-page]').click()
  await expect(section.getByText('Docs only', { exact: true })).toBeVisible()
  const removal = await refuseApi(page, ['sparsePresets.remove'])
  const remove = section.getByRole('button', { name: 'Delete Docs only' })
  await remove.click()
  await remove.click()
  await removal.untilCalled()
  await removal.refuse()
  await expect(section.getByRole('alert')).toHaveCount(1)
  await expect(section.getByText('Docs only', { exact: true })).toBeVisible()
})
