import { expect, test, type Locator, type Page } from '@playwright/test'

const run = '[data-native-chat-tool-run-state]'
const step = '[data-native-chat-step-text]'

async function openRuns(page: Page, name: string): Promise<Locator> {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  )
  await page.goto(`/fixtures.html?id=native-chat/tools/runs/NativeChatStepRuns:${name}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000
  })
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 60_000
  })
  return page.locator('[data-native-chat-transcript-column]')
}

/** How far in from the turn's left edge an element's first drawn word or picture stands. */
async function inset(column: Locator, element: Locator): Promise<number> {
  const edge = (await column.locator('[data-native-chat-turn-status]').first().boundingBox())!.x
  return (await element.boundingBox())!.x - edge
}

test('run lines stand on the 22px column and their steps on the 42px one', async ({ page }) => {
  test.setTimeout(90_000)
  const chat = await openRuns(page, 'liveOpened')
  const opened = chat.locator(`${run}[aria-expanded="true"]`)
  await expect(opened).toHaveCount(1)
  expect(await inset(chat, opened.getByText(/^Ran \d+ commands/))).toBe(22)
  expect(await inset(chat, chat.getByText('Working…', { exact: true }))).toBe(22)
  const live = chat.locator('[data-native-chat-turn-status="active"]')
  expect(await inset(chat, live.getByText(/^Working for/).last())).toBe(22)

  const words = chat.locator(`${step} > .truncate`)
  for (const each of await words.all()) {
    expect(await inset(chat, each)).toBe(42)
  }
  const detail = chat.locator('[data-native-chat-step-detail]')
  await expect(detail).toHaveCount(1)
  expect(await inset(chat, detail)).toBe(42)
  await expect(detail).toHaveCSS('border-top-width', '0px')
  // The picture the agent looked at stands under its own step, small.
  const picture = chat.locator('[data-native-chat-tool-run-row] :has(> img)')
  await expect(picture).toHaveCount(1)
  expect(await inset(chat, picture)).toBe(42)
  expect((await picture.boundingBox())!.height).toBeLessThan(60)
})

test('a turn ends on the row it ran on, its steps folded behind its time', async ({ page }) => {
  test.setTimeout(90_000)
  const chat = await openRuns(page, 'live')
  const bar = chat.locator('[data-native-chat-turn-status]').last()
  const ask = chat.locator('[data-native-chat-message-author="user"]').last()
  const drop = async () => (await bar.boundingBox())!.y - (await ask.boundingBox())!.y
  await expect(bar).toContainText('Working for')
  await expect(chat.locator(`${run}[data-native-chat-tool-run-state="live"]`)).toHaveCount(1)
  const before = await drop()

  await page.locator('[data-fixture-finish]').click()
  await expect(bar).toContainText('Worked for 1m 1s')
  expect(await drop()).toBe(before)
  await expect(chat.locator(run)).toHaveCount(0)
  const reply = chat.getByText('The plan is in')
  expect((await reply.boundingBox())!.y).toBeGreaterThan((await bar.boundingBox())!.y)
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('a reader further up keeps every row in place as the turn ends', async ({ page }) => {
  test.setTimeout(90_000)
  const chat = await openRuns(page, 'live')
  await page.locator('[data-native-chat-root]').evaluate((root) => {
    root.style.height = '260px'
  })
  const scroller = page.locator('[data-native-chat-scroll]')
  const atEnd = () =>
    scroller.evaluate((box) => box.scrollHeight - box.clientHeight - box.scrollTop < 2)
  await expect.poll(atEnd).toBe(true)
  await scroller.hover()
  await page.mouse.wheel(0, -160)
  await expect.poll(atEnd).toBe(false)
  const first = chat.locator(run).first()
  await expect(first).toBeVisible()
  const top = () => scroller.evaluate((box) => box.scrollTop)
  const [offset, place] = [await top(), (await first.boundingBox())!.y]

  await page.locator('[data-fixture-finish]').evaluate((button: HTMLElement) => button.click())
  await expect(chat.locator('[data-native-chat-turn-status]').last()).toContainText('Worked for')
  await page.waitForTimeout(300)
  expect(await top()).toBe(offset)
  expect((await first.boundingBox())!.y).toBe(place)
})
