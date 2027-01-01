// The MCP servers page when both halves of its read fail and no row is known, at the narrowest a Settings
// group gets, and the toast an earlier read left once a newer read lands.
import { expect, test, type Page } from '@playwright/test'
import { catalogWord, contentInsets, LANGUAGES, unseenWords } from './catalog-words'
import { openDesktop } from './click-geometry'
import { refuseApi } from './refused-api'

test.use({ viewport: { width: 900, height: 1400 } })

/** A Settings group's width in the main window at its narrowest, 600px. */
const NARROWEST_GROUP = 252
const FIXTURE = 'settings/settings-failed-answers:mcpPluginServers'
const BOTH = ['runtime.call:mcpServers.list', 'runtime.call:mcpServers.discover']
const FAILED = 'Couldn’t load MCP servers'

const toast = (page: Page) => page.locator('[data-sonner-toast]').getByText(FAILED)
const belowTop = async (page: Page) => (await page.locator('[data-below]').boundingBox())?.y

/** Answers one runtime method from now on with this result. */
const answer = (page: Page, method: string, result: unknown) =>
  page.evaluate(
    ({ method, result }) => {
      const runtime = window.api.runtime
      const call = runtime.call
      Reflect.set(runtime, 'call', (request: Parameters<typeof call>[0]) =>
        Reflect.get(Object(request), 'method') === method
          ? Promise.resolve({ ok: true, result })
          : call(request)
      )
    },
    { method, result }
  )

/**
 * Sonner takes a toast away by itself after four seconds; one that goes sooner than that was taken away,
 * and the time also covers the toast's way out.
 */
const TAKEN_AWAY = { timeout: 1500 }

// Remembered from a visit before, the page holds two of your servers, two from plugins and one in an
// agent; cold, it holds what it guesses. Either way the failure stands inside the page with its Try again,
// four pixels in from each edge, read whole, and the line below stays where the placeholder put it.
for (const remembered of [true, false]) {
  for (const language of LANGUAGES) {
    const held = remembered ? 'remembered rows' : 'nothing remembered'
    test(`the whole MCP page's failure stays inside it at the narrowest width with ${held} in ${language}`, async ({
      page
    }) => {
      const words = (key: string): string => catalogWord(language, key)
      const section = page.locator('[data-page]')
      const toggle = page.locator('[data-open-page]')
      const launch = async () => {
        await openDesktop(page, `${FIXTURE}&language=${language}`, 'light')
        await page.addStyleTag({ content: `[data-page] { width: ${NARROWEST_GROUP}px; }` })
      }
      await launch()
      if (remembered) {
        await toggle.click()
        await expect(section.getByText('Notes plugin', { exact: true })).toBeVisible()
      } else {
        await page.evaluate(() => localStorage.clear())
      }

      await launch()
      const read = await refuseApi(page, BOTH)
      await toggle.click()
      await read.untilCalled()
      const placeholder = await belowTop(page)
      await read.refuse()
      const title = section.getByText(words('emptyState.settings.mcpLoadFailed'), { exact: true })
      const retry = section.getByRole('button', { name: words('emptyState.retry') })
      await expect(title).toBeVisible()
      await expect(retry).toHaveCount(1)
      const failure = section.locator('[data-empty-state]').filter({
        has: page.getByRole('button', { name: words('emptyState.retry') })
      })
      const insets = await contentInsets(failure, section)
      expect(insets.left).toBeCloseTo(4, 1)
      expect(insets.right).toBeCloseTo(4, 1)
      const frame = await section.boundingBox()
      const button = await retry.boundingBox()
      expect(button!.x).toBeGreaterThanOrEqual(frame!.x)
      expect(button!.x + button!.width).toBeLessThanOrEqual(frame!.x + frame!.width)
      expect(await unseenWords(title, section)).toEqual({})
      expect(await belowTop(page)).toBeCloseTo(placeholder!, 1)
    })
  }
}

// A read that leaves a toast, because your servers stay on the page, then a newer read that answers or
// says its failure in place: the older toast goes at once, so a failure is said once, by its own read.
test('a newer MCP read that says its failure in place takes the older read’s toast away', async ({
  page
}) => {
  const section = page.locator('[data-page]')
  await openDesktop(page, FIXTURE, 'light')
  await answer(page, 'mcpServers.discover', { servers: [] })
  await page.locator('[data-open-page]').click()
  await expect(section.getByText('Tracker', { exact: true })).toBeVisible()
  const refresh = section.getByRole('button', { name: 'Refresh', exact: true })

  const listed = await refuseApi(page, ['runtime.call:mcpServers.list'])
  await refresh.click()
  await listed.untilCalled()
  await listed.refuse()
  await expect(toast(page)).toBeVisible()
  await expect(section.getByText('Tracker', { exact: true })).toBeVisible()

  // Yours is emptied and the agents are refused, so no row is known and the page says it in place.
  await answer(page, 'mcpServers.list', { servers: [], agentFiles: {} })
  const looked = await refuseApi(page, ['runtime.call:mcpServers.discover'])
  await refresh.click()
  await looked.untilCalled()
  await looked.refuse()
  await expect(
    section.locator('[data-empty-state]').getByText(FAILED, { exact: true })
  ).toHaveCount(1)
  await expect(toast(page)).toHaveCount(0, TAKEN_AWAY)
})

test('a newer MCP read that answers takes the older read’s toast away', async ({ page }) => {
  const section = page.locator('[data-page]')
  await openDesktop(page, FIXTURE, 'light')
  await page.locator('[data-open-page]').click()
  await expect(section.getByText('Tracker', { exact: true })).toBeVisible()
  const refresh = section.getByRole('button', { name: 'Refresh', exact: true })

  const listed = await refuseApi(page, ['runtime.call:mcpServers.list'])
  await refresh.click()
  await listed.untilCalled()
  await listed.refuse()
  await expect(toast(page)).toBeVisible()

  await refresh.click()
  await expect(toast(page)).toHaveCount(0, TAKEN_AWAY)
  await expect(section.locator('[data-empty-state]')).toHaveCount(0)
})
