import { expect, test, type Page } from '@playwright/test'

const url = '/fixtures.html?id=native-chat/pane/dock/NativeChatDockColumn:alignedDock'
const question = '.native-chat-question-card-surface'
const composer = '[data-composer-field] .native-chat-composer-capsule'

test.beforeEach(async ({ page }) => {
  test.setTimeout(60_000)
  await page.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => route.abort()
  )
})

async function openFixture(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 45_000
  })
}

test('dock edges match exactly at each content cap and pane width', async ({ page }) => {
  await openFixture(page, url)
  const root = page.locator('[data-native-chat-root]')
  await expect(root.locator(composer)).toBeVisible()
  for (const cap of ['46rem', '60rem', 'none']) {
    for (const width of [429, 729, 749, 769, 1009, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const [paneWidth, edges] = await root.evaluate(
        (element, { width, cap, question, composer }) => {
          element.style.width = `${width}px`
          element.style.setProperty('--chat-content-max-width', cap)
          const paneWidth = element.getBoundingClientRect().width
          return [
            paneWidth,
            [
              composer,
              question,
              '[data-native-chat-approval-card]',
              '[data-native-chat-queue] [aria-label="Queued messages"]'
            ].map((selector) => {
              const { left, right } = element.querySelector(selector)!.getBoundingClientRect()
              return [left, right]
            })
          ] as const
        },
        { width, cap, question, composer }
      )
      expect(paneWidth).toBe(width)
      const capPixels = cap === 'none' ? Infinity : Number.parseInt(cap, 10) * 16
      const expectedWidth = Math.min(width - (width < 640 ? 24 : 32), capPixels)
      expect(edges[0]![1]! - edges[0]![0]!).toBe(expectedWidth)
      expect(edges.slice(1), `cap ${cap} at pane width ${width}`).toEqual([
        edges[0],
        edges[0],
        edges[0]
      ])
    }
  }
})

test('Skip shares the header and leaves only the options below it', async ({ page }) => {
  await openFixture(page, url)
  const card = page.locator(question)
  const skip = card.getByRole('button', { name: 'Skip' })
  await expect(skip).toBeVisible()
  const hand = card.locator('svg.lucide-hand[fill="none"][stroke="currentColor"]')
  await expect(hand).toBeVisible()
  await expect(hand).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const needsYouColor = await card.evaluate((element) => {
    const reference = document.createElement('span')
    reference.style.color = 'var(--agent-question-text)'
    element.append(reference)
    const color = getComputedStyle(reference).color
    reference.remove()
    return color
  })
  await expect(hand).toHaveCSS('color', needsYouColor)
  await expect(card.locator('.native-chat-question-card-footer')).toHaveCount(0)
  const last = card.locator('[data-native-chat-question-option]').last()
  const lastBox = await last.boundingBox()
  const cardBox = await card.boundingBox()
  expect(cardBox!.height).toBe(118)
  expect(cardBox!.y + cardBox!.height - lastBox!.y - lastBox!.height).toBeLessThanOrEqual(8)
  await skip.click()
  await expect(card).toHaveCount(0)
  await expect(page.getByText('Queued', { exact: true })).toBeVisible()
  await expect(
    page.getByText('Check the keyboard focus in both themes.', { exact: true })
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '1 queued' })).toHaveCount(0)
})

test('an unsigned provider gets a dismissible prompt only after a send attempt', async ({
  page
}) => {
  await openFixture(page, '/fixtures.html?id=native-chat/ChatBottomLayout:botChat&unsigned')
  const dock = page.locator('[data-composer-field]')
  const notice = dock.getByText("Claude isn't signed in.", { exact: true })
  const editor = dock.locator('[contenteditable=true]')
  await expect(editor).toBeVisible({ timeout: 30_000 })
  await expect(notice).toHaveCount(0)
  await editor.fill('Check the release.')
  await editor.press('Enter')
  await expect(notice).toBeVisible()
  await expect(dock.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await dock.getByRole('button', { name: 'Switch model', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await dock.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(notice).toHaveCount(0)
  await expect(editor).toHaveText('Check the release.')
})
