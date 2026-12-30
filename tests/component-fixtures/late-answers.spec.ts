// What stays put, and what stays within reach, while an answer is on its way or turns out to be an error.
import { expect, test, type Locator } from '@playwright/test'
import { FIXTURE_THEMES, measure, measureAsync, openDesktop } from './click-geometry'
import { expectReachable, sendAnswer } from './late-answers'

const overflow = (part: Locator): Promise<number> =>
  part.evaluate((element) => element.scrollHeight - element.clientHeight)

test.describe('sharing a skill in a very short window', () => {
  const FIXTURE = 'skills/sharing/SkillShareDialog:shareSkill'

  test('reaches the whole of a long error and the buttons after it', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 200 })
    await openDesktop(page, FIXTURE)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Preparing preview')
    await sendAnswer(page, 'name-taken')
    const error = dialog.getByRole('alert')
    await expect(error).toContainText('is already in use')
    await page.waitForTimeout(400)
    expect((await error.boundingBox())?.height).toBeGreaterThanOrEqual(48)
    // A script can scroll a clipped box too, so ask whether a person can.
    expect(await overflow(dialog)).toBeGreaterThan(0)
    await expect(dialog).toHaveCSS('overflow-y', 'auto')
    await expectReachable(page, error)
    await expectReachable(page, dialog.getByRole('button', { name: 'Cancel' }))
    await expectReachable(page, dialog.getByRole('button', { name: 'Publish skill' }))
    await expectReachable(page, dialog.getByRole('heading'))
  })

  test('reaches the review, the progress, an error and every button', async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 200 })
    await openDesktop(page, FIXTURE)
    const dialog = page.getByRole('dialog')
    await sendAnswer(page, 'prepared')
    const publish = dialog.getByRole('button', { name: 'Publish skill' })
    await expect(publish).toBeEnabled()
    await page.waitForTimeout(400)
    const review = dialog.locator('[data-skill-share-review]')
    expect((await review.boundingBox())?.height).toBeGreaterThanOrEqual(80)
    const notes = review.getByRole('button', { name: 'Add release notes' })
    await expectReachable(page, notes)
    await notes.click()
    await expectReachable(page, publish)

    await publish.click()
    await expectReachable(page, dialog.getByRole('progressbar'))
    await expectReachable(page, dialog.getByRole('button', { name: 'Cancel upload' }))
    await sendAnswer(page, 'dropped')
    await expectReachable(page, dialog.getByRole('alert'))
    await expectReachable(page, publish)
    await expectReachable(page, dialog.getByRole('button', { name: 'Cancel' }))
    await expectReachable(page, notes)
    await expectReachable(page, dialog.getByRole('heading', { name: 'Share skill' }))

    // With a little more room only the review scrolls, and what surrounds it stays in view.
    await page.setViewportSize({ width: 700, height: 340 })
    await page.waitForTimeout(400)
    expect(await overflow(dialog)).toBeLessThanOrEqual(0)
    expect(await overflow(review)).toBeGreaterThan(0)
  })
})

for (const theme of FIXTURE_THEMES) {
  test(`Discover holds its list while it searches in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, 'artifacts/ArtifactsDiscoverTab:discoverSearch', theme)
    const list = page.locator('[data-artifacts-discover-list]')
    const more = page.locator('[data-artifacts-discover-more]')
    await sendAnswer(page, 'first')
    await expect(list).toContainText('Bakery 1')
    await more.scrollIntoViewIfNeeded()
    const anchors = {
      search: 'input[type="search"]',
      last: '[data-artifacts-discover-list] > :last-child',
      more: '[data-artifacts-discover-more]'
    }

    await measure(info, `${theme} load more`, more, anchors)
    await expect(more).toHaveAttribute('aria-busy', 'true')

    // Another search starts before that page is there: the list and the button hold, and the button waits.
    await measureAsync(info, `${theme} search`, page, anchors, async () => {
      await page.getByRole('searchbox').fill('florist')
      await page.getByRole('searchbox').press('Enter')
      await expect(more).toBeDisabled()
      await expect(more).not.toHaveAttribute('aria-busy')
    })
    await expect(list).toHaveAttribute('aria-busy', 'true')
    await expect(list).toContainText('Bakery 1')

    // Both requests are answered at once: only the search counts.
    await sendAnswer(page, 'second')
    await expect(list).toContainText('Florist 1')
    await expect(list).not.toContainText('Bakery')
    await expect(list.locator('> *')).toHaveCount(30)
    await expect(more).toBeEnabled()
    await more.click()
    await sendAnswer(page, 'more')
    await expect(list).toContainText('Bookshop 4')
    await expect(list).toContainText('Florist 1')
  })
}
