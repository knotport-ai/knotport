// The failed rows of paired phones and SSH hosts in every language, at every width a Settings group takes
// from the main window's narrowest (252px) to the content column's widest (704px): reading again moves
// nothing, and Try again stays inside the page.
import { expect, test, type Page } from '@playwright/test'
import { catalogWord, LANGUAGES, unseenWords } from './catalog-words'
import { openDesktop } from './click-geometry'
import { deferApi } from './deferred-api'
import { refuseApi } from './refused-api'

test.use({ viewport: { width: 900, height: 1400 } })

const WIDTHS = Array.from({ length: (704 - 252) / 2 + 1 }, (_, index) => 252 + index * 2)
const MOVES = 'runtimeEnvironments.managedKnotportd.listPendingMigrations'

type Places = { below: number; above: number | null; retryOut: boolean }[]

/**
 * At each width, as the page draws the section that wide: where the line below sits, where `above` sits if
 * given, and whether Try again runs past either edge of the page.
 */
const placesAt = (page: Page, retryName: string, above?: string) =>
  page.evaluate(
    ({ widths, retryName, above }) => {
      const section = document.querySelector<HTMLElement>('[data-page]')
      const below = document.querySelector('[data-below]')
      if (!section || !below) {
        throw new Error('The page or the line below is missing')
      }
      const retry = [...section.querySelectorAll('button')].find((button) =>
        button.textContent?.includes(retryName)
      )
      const over = above
        ? [...section.querySelectorAll('*')].find(
            (element) => element.childElementCount === 0 && element.textContent === above
          )
        : undefined
      const places = widths.map((width) => {
        section.style.width = `${width}px`
        const frame = section.getBoundingClientRect()
        const button = retry?.getBoundingClientRect()
        return {
          below: below.getBoundingClientRect().y,
          above: over ? over.getBoundingClientRect().y : null,
          retryOut: button ? button.left < frame.left || button.right > frame.right + 0.5 : false
        }
      })
      section.style.width = ''
      return places
    },
    { widths: WIDTHS, retryName, above }
  )

const moved = (now: Places, before: Places) =>
  WIDTHS.filter(
    (_, index) =>
      Math.abs(now[index]!.below - before[index]!.below) > 0.5 ||
      Math.abs((now[index]!.above ?? 0) - (before[index]!.above ?? 0)) > 0.5
  )

const outside = (places: Places) => WIDTHS.filter((_, index) => places[index]!.retryOut)

/** Puts a pairing QR code on the page, which picks the sentence for no phones. */
const showQrCode = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('fixture-qr-code', { detail: true }))
  })

for (const qr of [false, true]) {
  for (const language of LANGUAGES) {
    const withQr = qr ? ' with a QR code' : ''
    test(`a failed read of paired phones keeps the placeholder's place at every width in ${language}${withQr}`, async ({
      page
    }) => {
      const words = (key: string): string => catalogWord(language, key)
      const section = page.locator('[data-page]')
      await openDesktop(
        page,
        `settings/settings-failed-answers:noPhonesTranslated&language=${language}`,
        'light'
      )
      const held = await refuseApi(page, ['mobile.listDevices'])
      await page.locator('[data-open-page]').click()
      await held.untilCalled()
      if (qr) {
        await showQrCode(page)
      }
      await expect(section.locator('[role="status"][aria-busy="true"]')).toBeVisible()
      const placeholder = await placesAt(page, words('emptyState.retry'))
      const failure = section.locator('[role="status"]:not([aria-busy])')
      const retry = section.getByRole('button', { name: words('emptyState.retry') })
      const step = async (name: string) => {
        const places = await placesAt(page, words('emptyState.retry'))
        expect(moved(places, placeholder), `${name}: widths where the line below moved`).toEqual([])
        expect(outside(places), `${name}: widths where Try again leaves the page`).toEqual([])
      }
      await held.refuse()
      await expect(failure).toBeVisible()
      await step('refused')
      const again = await refuseApi(page, ['mobile.listDevices'])
      await retry.click()
      await again.untilCalled()
      await expect(retry).toHaveAttribute('aria-busy', 'true')
      await step('trying again')
      await again.refuse()
      await expect(retry).toBeEnabled()
      await step('refused again')
      await retry.click()
      await expect(failure).toHaveCount(0)
      await step('none paired')
    })
  }
}

// Only the unfinished moves are refused. Through the failure, a Try again held on the SSH hosts and a
// second refusal, the row neither grows nor shrinks and the servers above it stay put, at every width;
// Try again stays inside the page and the row is read whole at both ends of the range.
for (const language of LANGUAGES) {
  test(`the SSH hosts row keeps its size through Try again at every width in ${language}`, async ({
    page
  }) => {
    const words = (key: string): string => catalogWord(language, key)
    const section = page.locator('[data-page]')
    const title = section.getByText(words('emptyState.settings.sshHostsAndMovesLoadFailed'), {
      exact: true
    })
    const retryName = words('emptyState.retry')
    const retry = section.getByRole('button', { name: retryName })
    await openDesktop(
      page,
      `settings/settings-failed-answers:sshHostsTranslated&language=${language}`,
      'light'
    )
    const first = await refuseApi(page, [MOVES])
    await page.locator('[data-open-page]').click()
    await first.untilCalled()
    await first.refuse()
    await expect(title).toBeVisible()
    // With the unfinished moves unknown, the server list above doesn't say it has none: its line keeps its
    // place unseen and unsaid, and the failed row is the one thing said.
    const above = words('emptyState.servers.empty')
    const empty = section.getByText(above, { exact: true })
    await expect(empty).toBeHidden()
    await expect(empty.locator('xpath=ancestor::*[@aria-hidden="true"]')).toHaveCount(1)
    const said = section.getByRole('status')
    await expect(said.filter({ hasText: above })).toHaveCount(0)
    await expect(
      said.filter({ hasText: words('emptyState.settings.sshHostsAndMovesLoadFailed') })
    ).toHaveCount(1)
    const failed = await placesAt(page, retryName, above)
    expect(outside(failed), 'refused: widths where Try again leaves the page').toEqual([])
    for (const width of [252, 704]) {
      await page.addStyleTag({ content: `[data-page] { width: ${width}px; }` })
      expect(await unseenWords(title, section), `the row at ${width}px`).toEqual({})
    }
    await page.addStyleTag({ content: '[data-page] { width: auto; }' })

    const refused = await refuseApi(page, [MOVES])
    const hosts = await deferApi(page, 'ssh.listTargets')
    await retry.click()
    await hosts.untilCalled()
    await refused.untilCalled()
    await refused.refuse()
    await expect(retry).toHaveAttribute('aria-busy', 'true')
    const busy = await placesAt(page, retryName, above)
    expect(moved(busy, failed), 'trying again: widths where something moved').toEqual([])
    expect(outside(busy), 'trying again: widths where Try again leaves the page').toEqual([])
    await hosts.release()
    await expect(retry).toBeEnabled()
    const again = await placesAt(page, retryName, above)
    expect(moved(again, failed), 'refused again: widths where something moved').toEqual([])

    // Once both lists answer, the list above says it has none again, and says it once.
    await retry.click()
    await expect(empty).toBeVisible()
    await expect(said.filter({ hasText: above })).toHaveCount(1)
    await expect(title).toBeHidden()
  })
}
