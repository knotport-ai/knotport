import { expect, test, type Locator, type Page } from '@playwright/test'

const composer = '[data-composer-field] [data-native-chat-dock-pinned]'
const scrollBox = '[data-native-chat-scroll], [data-group-chat-scroll]'
const peopleTail = '[data-contact-message] [data-message-bubble-wrapper]'
const botTail =
  '[data-native-chat-transcript-tail] [data-native-chat-message-author="user"] .rounded-2xl'

async function openChat(page: Page, id: string, query = ''): Promise<void> {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  )
  await page.goto(`/fixtures.html?id=${id}${query}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000
  })
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 60_000
  })
}

async function gap(upper: Locator, lower: Locator): Promise<number> {
  const [top, bottom] = await Promise.all([upper.boundingBox(), lower.boundingBox()])
  if (!top || !bottom) {
    return Number.NaN
  }
  return bottom.y - (top.y + top.height)
}

async function expectCompactGap(upper: Locator, lower: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const pixels = await gap(upper, lower)
      return Number.isFinite(pixels) && pixels >= 12 && pixels <= 24
    })
    .toBe(true)
}

async function clipping(box: Locator): Promise<Record<string, number>> {
  return box.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const clipped = { top: 0, right: 0, bottom: 0, left: 0 }
    const clips = (overflow: string): boolean => /^(auto|scroll|hidden|clip)$/.test(overflow)
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor)
      const bounds = ancestor.getBoundingClientRect()
      const left = bounds.left + ancestor.clientLeft
      const top = bounds.top + ancestor.clientTop
      if (clips(style.overflowX)) {
        clipped.left = Math.max(clipped.left, left - rect.left)
        clipped.right = Math.max(clipped.right, rect.right - (left + ancestor.clientWidth))
      }
      if (clips(style.overflowY)) {
        clipped.top = Math.max(clipped.top, top - rect.top)
        clipped.bottom = Math.max(clipped.bottom, rect.bottom - (top + ancestor.clientHeight))
      }
    }
    return clipped
  })
}

const fullyInside = { top: 0, right: 0, bottom: 0, left: 0 }

for (const history of ['short', 'long']) {
  const query = history === 'long' ? '&long' : ''
  for (const kind of ['direct', 'group']) {
    test(`${kind} chat with ${history} history clears the composer after a local bot reply`, async ({
      page
    }) => {
      test.setTimeout(90_000)
      await openChat(page, `people/ChatBottomLayout:${kind}`, query)
      const tail = page.locator(peopleTail).last()
      const card = page.locator(composer)
      await expect(tail).toContainText('@Robin')
      await expectCompactGap(tail, card)
      if (history === 'long') {
        await expect(page.locator('[data-virtualized-transcript]')).toBeVisible()
        expect(await page.locator(peopleTail).count()).toBeLessThan(190)
        await page.locator(scrollBox).evaluate((element) => {
          element.scrollTop = 0
        })
        const jump = page.getByRole('button', { name: 'Jump to latest' })
        await expect(jump).toBeVisible()
        expect(await clipping(jump)).toEqual(fullyInside)
        await jump.click()
        await expect(tail).toContainText('@Robin')
      }
      await page.evaluate(() => Reflect.get(window, 'startFixtureBotReply')())
      const working = page.locator('[data-agent-run-progress]')
      await expect(working).toBeVisible()
      expect(await clipping(working)).toEqual(fullyInside)
      await page.evaluate(() => Reflect.get(window, 'finishFixtureBotReply')())
      await expect(tail).toContainText('The release checklist is ready for your review.')
      const localReply = page.locator('[data-contact-message]').last()
      await expect(localReply.getByText('Owner · You · Local only', { exact: true })).toBeVisible()
      await expect(working).toHaveCount(0)
      await expectCompactGap(tail, card)
      expect(await clipping(tail)).toEqual(fullyInside)
      await expect(page.locator('[data-native-chat-root][data-native-chat-dock-fit]')).toHaveCount(
        0
      )
    })
  }

  test(`bot chat with ${history} history keeps its last bubble close to the idle composer`, async ({
    page
  }) => {
    test.setTimeout(90_000)
    await openChat(page, 'native-chat/ChatBottomLayout:botChat', query)
    const tail = page.locator(botTail)
    await expect(tail).toContainText('Please review the three pending release decisions.')
    if (history === 'long') {
      const rows = await page
        .locator('[data-native-chat-window] [data-native-chat-row-key]')
        .count()
      expect(rows).toBeLessThan(190)
    }
    await expectCompactGap(tail, page.locator(composer))
    expect(await clipping(tail)).toEqual(fullyInside)
  })
}

for (const theme of ['light', 'dark']) {
  test(`the Needs you capsule and its actions are fully visible in ${theme}`, async ({ page }) => {
    test.setTimeout(90_000)
    await openChat(page, 'native-chat/ChatBottomLayout:botChat', `&review&theme=${theme}`)
    const pill = page.getByRole('button', { name: '3 needs you Review' })
    const tail = page.locator(botTail)
    const card = page.locator(composer)
    await expect(pill).toBeVisible()
    await expect.poll(() => clipping(pill)).toEqual(fullyInside)
    await expect.poll(() => gap(tail, pill)).toBeGreaterThanOrEqual(12)
    await expect.poll(() => gap(pill, card)).toBe(10)
    expect(await clipping(tail)).toEqual(fullyInside)
    await expect(page.locator('[data-native-chat-root][data-native-chat-dock-fit]')).toHaveCount(0)
    await pill.click()
    await expect(page.locator('[data-needs-you-row]')).toHaveCount(3)
  })
}
