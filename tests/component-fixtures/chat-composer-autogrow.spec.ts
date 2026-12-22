import { expect, test, type Page } from '@playwright/test'

// Every docked chat composer, whichever editor it is built on, must size itself to its draft.
const composers = [
  { name: 'group', id: 'bots/UnifiedGroupChat:unifiedGroupChat' },
  { name: 'private', id: 'people/private-mode/PrivateModeChat:activeDirectTimeline' },
  { name: 'direct', id: 'people/ChatBottomLayout:direct' },
  { name: 'bot', id: 'native-chat/ChatBottomLayout:botChat' }
]
const field = '[data-composer-field] :is(textarea, [data-native-chat-prompt-editor])'
const maxLines = 8
const longUrl = `https://example.com/${'release-download-path/'.repeat(12)}app.apk`
const pasted = [
  'Release links:',
  '• iPhone: https://example.com/ios',
  '• Android: https://example.com/android',
  '• Mac: https://example.com/mac',
  'Please check each one today.'
].join('\n')

type Geometry = {
  height: number
  lineHeight: number
  hidden: number
  cardTop: number
  cardBottom: number
  gapToToolbar: number
}

async function openComposer(page: Page, id: string): Promise<void> {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  )
  // Inside the holiday window, so the decorated card is the one measured.
  await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'))
  await page.goto(`/fixtures.html?id=${id}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 60_000
  })
  await expect(page.locator(field)).toBeVisible({ timeout: 30_000 })
  await page.locator(field).click()
}

function geometry(page: Page): Promise<Geometry> {
  return page.locator(field).evaluate((editor) => {
    const card = editor.closest('.native-chat-composer-capsule')!.getBoundingClientRect()
    const box = editor.getBoundingClientRect()
    const buttonTops = Array.from(
      editor.closest('.native-chat-composer-capsule')!.querySelectorAll('button')
    )
      .map((button) => button.getBoundingClientRect())
      .filter((rect) => rect.height > 0)
      .map((rect) => rect.top)
    return {
      height: box.height,
      lineHeight: Number.parseFloat(getComputedStyle(editor).lineHeight),
      hidden: editor.scrollHeight - editor.clientHeight,
      cardTop: card.top,
      cardBottom: card.bottom,
      gapToToolbar: Math.min(...buttonTops) - box.bottom
    }
  })
}

async function paste(page: Page, text: string): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate((value) => navigator.clipboard.writeText(value), text)
  await page.keyboard.press('ControlOrMeta+V')
}

async function clear(page: Page): Promise<void> {
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('Backspace')
}

function expectLines(now: Geometry, idle: Geometry, lines: number): void {
  expect(Math.abs(now.height - lines * now.lineHeight)).toBeLessThanOrEqual(1)
  expect(now.hidden).toBeLessThanOrEqual(1)
  expectGrewUpward(now, idle)
}

function expectGrewUpward(now: Geometry, idle: Geometry): void {
  expect(Math.abs(now.cardBottom - idle.cardBottom)).toBeLessThanOrEqual(1)
  expect(
    Math.abs(idle.cardTop - now.cardTop - (now.height - idle.height)),
    'the card rises by what the text gained'
  ).toBeLessThanOrEqual(1)
  expect(now.gapToToolbar).toBeGreaterThanOrEqual(0)
}

test.describe.configure({ timeout: 120_000 })

for (const { name, id } of composers) {
  test(`${name} composer grows upward with its draft and shrinks back`, async ({ page }) => {
    await openComposer(page, id)
    const idle = await geometry(page)
    expect(idle.height).toBe(24)

    for (const line of [1, 2, 3, 4]) {
      await page.keyboard.type(`Line ${line}`)
      if (line > 1) {
        expectLines(await geometry(page), idle, line)
      }
      await page.keyboard.press('Shift+Enter')
    }
    await clear(page)
    expect(await geometry(page)).toEqual(idle)

    await paste(page, pasted)
    expectLines(await geometry(page), idle, 5)
    await clear(page)
    expect(await geometry(page)).toEqual(idle)
  })

  test(`${name} composer follows soft wraps as the window resizes`, async ({ page }) => {
    await openComposer(page, id)
    const idle = await geometry(page)
    await paste(page, longUrl)
    const wide = await geometry(page)
    expect(wide.height).toBeGreaterThan(wide.lineHeight * 1.9)
    expect(wide.hidden).toBeLessThanOrEqual(1)
    expectGrewUpward(wide, idle)
    await page.setViewportSize({ width: 640, height: 720 })
    await page.locator('[data-composer-field]').evaluate((element) => {
      element.style.width = '560px'
    })
    await expect.poll(async () => (await geometry(page)).height).toBeGreaterThan(wide.height + 10)
    expect((await geometry(page)).hidden).toBeLessThanOrEqual(1)
    await page.setViewportSize({ width: 1000, height: 720 })
    await page.locator('[data-composer-field]').evaluate((element) => {
      element.style.width = ''
    })
    await expect.poll(async () => (await geometry(page)).height).toBe(wide.height)
  })

  test(`${name} composer stops at ${maxLines} whole lines and scrolls inside`, async ({ page }) => {
    await openComposer(page, id)
    const idle = await geometry(page)
    await paste(page, Array.from({ length: 24 }, (_, line) => `Line ${line + 1}`).join('\n'))
    const full = await geometry(page)
    expect(Math.abs(full.height - maxLines * full.lineHeight)).toBeLessThanOrEqual(1)
    expect(full.hidden).toBeGreaterThan(full.lineHeight * 15)
    expectGrewUpward(full, idle)
    // Resting at the end shows whole lines: no half line peeks in under the top edge.
    const partial = await page.locator(field).evaluate((editor) => {
      editor.scrollTop = editor.scrollHeight
      const line = Number.parseFloat(getComputedStyle(editor).lineHeight)
      const offset = editor.scrollTop % line
      return Math.min(offset, line - offset)
    })
    expect(partial).toBeLessThanOrEqual(1.5)
    await clear(page)
    expect(await geometry(page)).toEqual(idle)
  })
}

test('sending returns the group composer to one line', async ({ page }) => {
  await openComposer(page, composers[0]!.id)
  const idle = await geometry(page)
  await paste(page, pasted)
  expect((await geometry(page)).height).toBeGreaterThan(idle.height)
  await page.keyboard.press('Enter')
  await expect(page.locator(field)).toHaveValue('')
  expect((await geometry(page)).height).toBe(idle.height)
})

test('a long group name leaves the empty composer on one line', async ({ page }) => {
  await openComposer(page, composers[0]!.id)
  await page.locator(field).evaluate((editor) => {
    editor.setAttribute('placeholder', `Message ${'Quarterly release planning '.repeat(12)}`)
  })
  expect((await geometry(page)).height).toBe(24)
})

test('a highlighted mention stays on its text once a long draft scrolls', async ({ page }) => {
  await openComposer(page, composers[0]!.id)
  await paste(page, `@Remember anything ${'please check every release link again '.repeat(60)}`)
  const backdrop = page.locator('[data-mention-highlight-backdrop]')
  await expect(backdrop).toBeVisible()
  const [text, highlight] = await Promise.all(
    [page.locator(field), backdrop].map((locator) =>
      locator.evaluate((element) => ({
        width: element.clientWidth,
        height: element.clientHeight,
        content: element.scrollHeight,
        top: element.scrollTop
      }))
    )
  )
  expect(highlight).toEqual(text)
})
