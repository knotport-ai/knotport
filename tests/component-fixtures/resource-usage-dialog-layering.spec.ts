import { expect, test, type Page } from '@playwright/test'
import { openDesktop } from './click-geometry'

// The Resource Manager's confirmations render beside its popover, which stays open beneath them. They
// used a fixed z-[80] to clear it and now stack above it by the overlay layer rule (issue #392).
// Synthetic data: the fixture's invented terminal sessions.
const FIXTURE = 'status-bar/resources/popover/resource-usage-popover-states:ptys380'
const POPOVER = '[data-slot="popover-content"]'
const DIALOG = '[data-slot="dialog-content"]'

async function zIndex(page: Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const layer = element.closest<HTMLElement>('[data-radix-popper-content-wrapper]') ?? element
      return Number(getComputedStyle(layer).zIndex)
    })
}

/** The confirmation paints over the popover where the two overlap, and closing it leaves the popover. */
async function expectAbovePopover(page: Page, title: string): Promise<void> {
  const dialog = page.locator(DIALOG)
  await expect(dialog.getByRole('heading', { name: title })).toBeVisible()
  const popoverZ = await zIndex(page, POPOVER)
  expect(await zIndex(page, DIALOG)).toBeGreaterThan(popoverZ)
  expect(await zIndex(page, '[data-slot="dialog-overlay"]')).toBeGreaterThan(popoverZ)
  const box = (await page.locator(POPOVER).boundingBox())!
  const covered = await page.evaluate(
    ([x, y]) => {
      const style = document.createElement('style')
      style.textContent = '* { pointer-events: auto !important; }'
      document.head.append(style)
      const hit = document.elementFromPoint(x!, y!)
      style.remove()
      return hit?.closest('[data-slot]')?.getAttribute('data-slot') ?? 'none'
    },
    [box.x + 24, box.y + 16]
  )
  expect(covered).toMatch(/^dialog-(overlay|content)$/)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.locator(POPOVER)).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await openDesktop(page, FIXTURE, 'light')
  await expect(page.locator(POPOVER)).toBeVisible()
})

test('ending a workspace’s terminals asks above the Resource Manager', async ({ page }) => {
  await page
    .getByRole('button', { name: /^main · atlas-web/ })
    .first()
    .hover()
  await page.getByRole('button', { name: 'End all PTYs in main · atlas-web' }).click()
  await expectAbovePopover(page, 'End all terminals?')
})

test('the daemon actions from its menu ask above the Resource Manager', async ({ page }) => {
  for (const [item, title] of [
    ['Restart local daemon…', /restart/i],
    ['Kill all sessions…', /kill all/i]
  ] as const) {
    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: item }).click()
    const heading = page.locator(DIALOG).getByRole('heading').first()
    await expect(heading).toHaveText(title)
    await expectAbovePopover(page, (await heading.textContent())!)
  }
})
