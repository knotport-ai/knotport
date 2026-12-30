// The servers page when its SSH hosts can't be read: the failure slides open in the notice slot as one row
// with one Try again, and reading again keeps or shuts it without moving anything else.
import { expect, test, type Page } from '@playwright/test'
import { measureAsync, openDesktop, recordAsync } from './click-geometry'
import { refuseApi } from './refused-api'

test.use({ viewport: { width: 900, height: 1400 } })

const ANCHORS = { page: '[data-page]', below: '[data-below]' }

/** Two frames, long enough for what was just done to have laid out. */
const nextFrames = (page: Page) => () =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )

// The SSH hosts on the servers page: a refused read slides open in its notice slot as one row with one Try
// again, said once, and the slide is the only motion. Try again reads again and is busy until it answers;
// refused, the row stays as it was; answered, the slot slides shut and everything below is back in place.
test('a refused SSH hosts read slides open in its slot, and Try again reads it again', async ({
  page
}, info) => {
  const section = page.locator('[data-page]')
  const toggle = page.locator('[data-open-page]')
  const failed = section.getByText('Couldn’t load SSH hosts', { exact: true })
  const said = section
    .locator('[role="status"], [role="alert"], [aria-live]')
    .filter({ hasText: 'Couldn’t load SSH hosts' })
  const row = section
    .locator('[data-empty-state]')
    .filter({ has: page.getByText('Couldn’t load SSH hosts', { exact: true }) })
  const retry = row.getByRole('button', { name: 'Try again' })
  const below = page.locator('[data-below]')
  await openDesktop(page, 'settings/settings-failed-answers:sshHosts', 'light')
  await toggle.click()
  await expect(section.getByText('No servers yet', { exact: true })).toBeVisible()
  const read = await refuseApi(page, ['ssh.listTargets'])
  await nextFrames(page)()
  const unfailed = (await below.boundingBox())?.y
  await expect(failed).toHaveCount(0)

  await toggle.click()
  await toggle.click()
  await read.untilCalled()
  // The slide is seen with motion on; the row itself doesn't fade or rise as well.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const opening = await recordAsync(info, 'SSH hosts refused', page, ANCHORS, read.refuse, {
    rendered: () => expect(failed).toBeVisible()
  })
  expect(
    new Set(opening.frames.map(({ boxes }) => Math.round(boxes.below.y))).size
  ).toBeGreaterThan(2)
  await expect(row).not.toHaveClass(/empty-state-enter/)
  await expect(said).toHaveCount(1)
  await expect(retry).toHaveCount(1)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })

  const again = await refuseApi(page, ['ssh.listTargets'])
  await measureAsync(info, 'SSH hosts read again', page, ANCHORS, () => retry.click(), {
    rendered: () => expect(retry).toHaveAttribute('aria-busy', 'true')
  })
  await again.untilCalled()
  await measureAsync(info, 'SSH hosts refused again', page, ANCHORS, again.refuse, {
    rendered: () => expect(retry).toBeEnabled()
  })
  await expect(said).toHaveCount(1)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const closing = await recordAsync(
    info,
    'SSH hosts answered',
    page,
    ANCHORS,
    () => retry.click(),
    {
      rendered: () => expect(failed).toHaveCount(0)
    }
  )
  expect(
    new Set(closing.frames.map(({ boxes }) => Math.round(boxes.below.y))).size
  ).toBeGreaterThan(2)
  expect((await below.boundingBox())?.y).toBe(unfailed)
})
