import { expect, test, type Page } from '@playwright/test'

test.describe.configure({ timeout: 180000 })

const STATES = [
  'populated',
  'accountsOpen',
  'accountsOpenNarrow',
  'empty',
  'revokeGitHub',
  'attachPlan',
  'agentsOpen'
] as const
/** Set to a folder to also keep a picture of every state. */
const SHOTS = process.env.KNOTPORT_FIXTURE_SHOTS

async function openState(page: Page, state: string, theme: string, width: number): Promise<void> {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  )
  await page.setViewportSize({ width, height: 800 })
  await page.goto(
    `/fixtures.html?id=settings/integrations/ConnectionsPane:${state}&theme=${theme}`,
    {
      waitUntil: 'commit'
    }
  )
  await page.locator('html[data-fixture-state=ready]').waitFor({ timeout: 90000 })
}

for (const theme of ['light', 'dark']) {
  for (const state of STATES) {
    test(`${state} keeps to its cards in ${theme}`, async ({ page }) => {
      await openState(page, state, theme, state === 'accountsOpenNarrow' ? 480 : 1280)
      const faults = await page.evaluate(() => {
        const found: string[] = []
        const visible = (element: Element): boolean => element.getClientRects().length > 0
        for (const card of document.querySelectorAll('[data-settings-group-card]')) {
          const box = card.getBoundingClientRect()
          for (const element of card.querySelectorAll('*')) {
            if (!visible(element)) {
              continue
            }
            const style = getComputedStyle(element)
            const sides = [
              style.borderTopWidth,
              style.borderRightWidth,
              style.borderBottomWidth,
              style.borderLeftWidth
            ].map(Number.parseFloat)
            const isRow = element.matches('[data-settings-row]')
            if (sides.some((side, index) => side > 0 && !(isRow && index === 0))) {
              found.push(`border: ${element.tagName} ${element.className}`)
            }
            if (element.matches('button')) {
              const { left, right } = element.getBoundingClientRect()
              if (left < box.left - 1 || right > box.right + 1) {
                found.push(`outside: ${element.textContent}`)
              }
              if (/\bbg-(?:primary|secondary|destructive)\b/.test(element.className)) {
                found.push(`filled: ${element.textContent}`)
              }
            }
          }
          if (card.scrollWidth > card.clientWidth + 1) {
            found.push(`overflow: ${card.scrollWidth} > ${card.clientWidth}`)
          }
        }
        return found
      })
      if (SHOTS) {
        await page.screenshot({ path: `${SHOTS}/${state}-${theme}.png`, fullPage: true })
      }
      expect(faults).toEqual([])
    })
  }
}

for (const [state, width] of [
  ['populated', 1280],
  ['empty', 1280],
  ['accountsOpen', 1280],
  ['accountsOpenNarrow', 480],
  ['agentsOpen', 1280]
] as const) {
  test(`${state} ends every row on one edge at ${width}`, async ({ page }) => {
    await openState(page, state, 'light', width)
    const strays = await page.evaluate(() => {
      /** How far a control's own ink, not its hover fill, ends from the card's inner edge. */
      const inkRight = (element: Element): number => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const drawn = [...element.querySelectorAll('svg *')].map(
          (shape) => shape.getBoundingClientRect().right
        )
        return drawn.length > 0 ? Math.max(...drawn) : range.getBoundingClientRect().right
      }
      const found: string[] = []
      for (const card of document.querySelectorAll('[data-settings-group-card]')) {
        const edge = card.getBoundingClientRect().right - 12
        const ends = [
          ...card.querySelectorAll('[data-connection-rail] > :last-child:not(:empty)'),
          ...card.querySelectorAll('li button[aria-haspopup=menu]')
        ].filter((element) => element.getClientRects().length > 0)
        for (const element of ends) {
          const off = inkRight(element) - edge
          // Google's three menus share a line; only the last one meets the edge.
          const cell = element.closest('[data-usage-cell]')
          if (
            cell?.nextElementSibling &&
            getComputedStyle(cell.parentElement!).display === 'grid'
          ) {
            continue
          }
          if (Math.abs(off) > 1.5) {
            found.push(`${element.getAttribute('aria-label') ?? element.textContent}: ${off}`)
          }
        }
        // Whatever sits before the chevron lines up too.
        const before = [...card.querySelectorAll('[data-connection-rail]:has([aria-expanded])')]
          .map((rail) => [...rail.children].at(-2)?.getBoundingClientRect().right)
          .filter((right) => right !== undefined)
        if (new Set(before.map(Math.round)).size > 1) {
          found.push(`columns: ${before.join(', ')}`)
        }
      }
      return found
    })
    expect(strays).toEqual([])
  })
}

test('puts a note under its line once the card is narrow', async ({ page }) => {
  const gap = async (state: string, width: number): Promise<number> => {
    await openState(page, state, 'light', width)
    const line = page.getByRole('listitem', { name: 'Release Bot, Auto write' })
    const menu = await line
      .getByRole('button', { name: 'Release Bot access to GitHub' })
      .boundingBox()
    const note = await line.getByText('2 repositories').boundingBox()
    return (note?.y ?? 0) - ((menu?.y ?? 0) + (menu?.height ?? 0))
  }
  expect(await gap('accountsOpen', 1280)).toBeLessThan(0)
  expect(await gap('accountsOpenNarrow', 480)).toBeGreaterThanOrEqual(0)
})

test('goes from the row to an access by keyboard', async ({ page }) => {
  await openState(page, 'populated', 'light', 1280)
  const row = page.getByRole('button', { name: 'Who can use Linear' })
  await row.press('Enter')
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  const access = page.getByRole('button', { name: /^Planner access to Linear/ })
  await access.press('Enter')
  await expect(page.getByRole('menuitemradio', { name: 'Ask on write' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(access).toBeFocused()
})
