import { expect, test, type Locator, type Page } from '@playwright/test'

// Every docked chat composer, whichever editor it is built on, must size itself to its draft.
const composers = [
  { name: 'group', id: 'bots/UnifiedGroupChat:unifiedGroupChat' },
  { name: 'private', id: 'people/private-mode/PrivateModeChat:activeDirectTimeline' },
  { name: 'direct', id: 'people/ChatBottomLayout:direct' },
  { name: 'bot', id: 'native-chat/ChatBottomLayout:botChat' }
]
const textBox = ':is(textarea, [data-native-chat-prompt-editor])'
const field = `[data-composer-field] ${textBox}`
const card = '.native-chat-composer-capsule'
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
    const send = Array.from(
      editor.closest('.native-chat-composer-capsule')!.querySelectorAll('button')
    ).at(-1)!
    return {
      height: box.height,
      lineHeight: Number.parseFloat(getComputedStyle(editor).lineHeight),
      hidden: editor.scrollHeight - editor.clientHeight,
      cardTop: card.top,
      cardBottom: card.bottom,
      gapToToolbar: send.getBoundingClientRect().top - box.bottom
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

// The full pages where there is one, so the composer has the app's real room above it.
const attachmentComposers = [
  { name: 'group', id: 'people/ChatBottomLayout:group', message: 'The upload and restore' },
  { name: 'private', id: composers[1]!.id, message: 'Got it.' },
  { name: 'direct', id: composers[2]!.id, message: 'The upload and restore' },
  { name: 'bot', id: composers[3]!.id, message: 'Please review' }
]
const imageStrip = ':is([data-chat-composer-attachments], [data-native-chat-composer-images])'
const fileStrip = '[data-staged-chat-documents]'
const removeAttachment = `${card} :is([data-remove-image-attachment], [aria-label="Remove attachment"], [data-staged-chat-document] button)`
const documents = ['Release plan.pdf', 'Meeting notes.docx', 'composer.tsx']

/** Stands in for the desktop's clipboard and file store, which a browser page has none of. */
async function stubFileStore(page: Page): Promise<void> {
  await page.evaluate(() => {
    const ok = (value: unknown): unknown => ({ ok: true, value })
    let saved = 0
    Reflect.set(window, 'pastedPaths', [])
    const api: object = Reflect.get(window, 'api')
    Reflect.set(api, 'collaboration', {
      ...Reflect.get(api, 'collaboration'),
      capabilities: async () => ok({ files: true }),
      files: {
        stageBytes: async ({ name }: { name: string }) =>
          ok({ selectionHandle: crypto.randomUUID(), name, sha256: '0'.repeat(64), sizeBytes: 1 })
      }
    })
    Object.assign(Reflect.get(api, 'ui'), {
      readClipboardPasteContent: async () => {
        const filePaths = Reflect.get(window, 'pastedPaths')
        return { text: '', filePaths, hasImage: filePaths.length === 0 }
      },
      saveClipboardImageAsTempFile: async () => `/tmp/pasted-${++saved}.png`,
      copyFilesToChatAttachments: async (paths: string[]) => ({
        attached: paths.map((sourcePath) => ({ sourcePath, path: sourcePath })),
        skipped: [],
        failed: []
      })
    })
  })
}

async function pasteFiles(page: Page, names: readonly string[]): Promise<void> {
  await page.locator(field).evaluate(async (editor, names) => {
    const data = new DataTransfer()
    for (const name of names) {
      const image = name.endsWith('.png')
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      canvas.getContext('2d')!.fillRect(0, 0, 64, 64)
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
      data.items.add(
        new File([image ? png! : 'text'], name, {
          type: image ? 'image/png' : 'application/octet-stream'
        })
      )
      if (!image) {
        Reflect.set(window, 'pastedPaths', [...Reflect.get(window, 'pastedPaths'), `/tmp/${name}`])
      }
    }
    editor.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    )
  }, names)
}

/** Pastes one picture at a time: a bot chat takes one per paste, as the clipboard holds one. */
async function attachImages(page: Page, count: number): Promise<void> {
  await page.evaluate(() => Reflect.set(window, 'pastedPaths', []))
  for (let image = 1; image <= count; image++) {
    await pasteFiles(page, [`shot-${image}.png`])
    await expect(page.locator(`${card} ${imageStrip} img`)).toHaveCount(image)
  }
}

async function attachFiles(page: Page, bot: boolean, names = documents): Promise<void> {
  await page.evaluate(() => Reflect.set(window, 'pastedPaths', []))
  await pasteFiles(page, names)
  // A bot chat names its files in the text; the others keep a row of chips.
  const chips = bot
    ? page.locator(`${field} [data-native-chat-file-reference]`)
    : page.locator(`${fileStrip} > li`)
  await expect(chips).toHaveCount(names.length)
}

async function clearAttachments(page: Page): Promise<void> {
  const remove = page.locator(removeAttachment)
  while ((await remove.count()) > 0) {
    await remove.first().click()
  }
  await page.locator(field).click()
}

/** Starts a reply to a message and returns the button that cancels it. */
async function replyTo(page: Page, message: string): Promise<Locator> {
  await page.locator('[data-native-chat-root]').getByText(message).last().click({ button: 'right' })
  // A bot chat's menu ignores a close right after it opens, which a stopped clock never gets past.
  await page.clock.setFixedTime(new Date('2026-12-22T12:00:01Z'))
  await page.getByRole('menuitem', { name: /^(Quote|Reply)$/ }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  const cancel = page.locator(card).getByRole('button', { name: 'Cancel reply' })
  await expect(cancel).toBeVisible()
  await page.locator(field).click()
  return cancel
}

/** Pastes text after what is there, where a bot chat keeps its image and file chips. */
async function pasteAtEnd(page: Page, text: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+ArrowDown')
  await paste(page, text)
}

/** The card's parts from top to bottom: each starts below the last, and none is cut. */
async function expectStacked(page: Page, parts: readonly string[]): Promise<void> {
  const layout = await page.locator(card).evaluate((element, parts) => {
    const rect = element.getBoundingClientRect()
    const snow = element.parentElement!.querySelector('.composer-snowbank')?.getBoundingClientRect()
    const send = Array.from(element.querySelectorAll('button')).at(-1)!.getBoundingClientRect()
    return {
      top: rect.top,
      bottom: rect.bottom,
      send: { top: send.top, bottom: send.bottom },
      snow: snow?.top,
      boxes: parts.map((part) => {
        const box = element.querySelector(part)!
        const { top, bottom } = box.getBoundingClientRect()
        return { part, top, bottom, hidden: box.scrollHeight - box.clientHeight }
      })
    }
  }, parts)
  let above = layout.top
  for (const { part, top, bottom, hidden } of layout.boxes) {
    expect(top, `${part} starts below what is above it`).toBeGreaterThanOrEqual(above)
    expect(hidden, `${part} shows all of itself`).toBeLessThanOrEqual(1)
    above = bottom
  }
  expect(layout.send.top).toBeGreaterThanOrEqual(above)
  expect(layout.snow, 'the winter trim is on').toBeDefined()
  expect(layout.send.bottom).toBeLessThan(layout.bottom)
}

for (const { name, id, message } of attachmentComposers) {
  const bot = name === 'bot'

  test(`${name} composer grows with images, files and a reply, then shrinks back`, async ({
    page
  }) => {
    await openComposer(page, id)
    await stubFileStore(page)
    const idle = await geometry(page)

    async function expectRoomFor(parts: readonly string[], text: string): Promise<void> {
      const before = await geometry(page)
      await pasteAtEnd(page, text)
      const now = await geometry(page)
      const lines = text.split('\n').length
      expect(now.height).toBeGreaterThanOrEqual(lines * now.lineHeight - 1)
      expectGrewUpward(now, before)
      expect(Math.abs(now.cardBottom - idle.cardBottom)).toBeLessThanOrEqual(1)
      await expectStacked(page, [...parts, textBox])
      await clear(page)
      expect((await geometry(page)).height).toBe(idle.height)
      await clearAttachments(page)
    }

    for (const count of [1, 3]) {
      await attachImages(page, count)
      await expectRoomFor([imageStrip], pasted)
      await expect.poll(() => geometry(page)).toEqual(idle)
    }
    await attachFiles(page, bot)
    await expectRoomFor(bot ? [] : [fileStrip], pasted)
    await expect.poll(() => geometry(page)).toEqual(idle)

    const reply = await replyTo(page, message)
    await attachImages(page, 3)
    await attachFiles(page, bot)
    const parts = ['[aria-label="Cancel reply"]', imageStrip, ...(bot ? [] : [fileStrip])]
    await expectRoomFor(parts, `@Robin ${pasted}\nThanks!`)
    await reply.click()
    await expect.poll(() => geometry(page)).toEqual(idle)
  })

  test(`${name} composer shows whole rows of many attachments`, async ({ page }) => {
    await openComposer(page, id)
    await stubFileStore(page)
    await page.locator('[data-composer-field]').evaluate((element) => {
      element.style.width = '300px'
    })
    await attachImages(page, 10)
    const strips = [imageStrip]
    if (!bot) {
      await attachFiles(
        page,
        bot,
        Array.from({ length: 8 }, (_, file) => `A file with a rather long name ${file}.pdf`)
      )
      strips.push(fileStrip)
    }
    for (const strip of strips) {
      for (const end of ['top', 'bottom']) {
        const cut = await page.locator(`${card} ${strip}`).evaluate((element, end) => {
          element.scrollTop = end === 'top' ? 0 : element.scrollHeight
          const view = element.getBoundingClientRect()
          return Array.from(element.children, (child) => child.getBoundingClientRect()).filter(
            (item) =>
              (item.top < view.top && item.bottom > view.top + 1) ||
              (item.bottom > view.bottom && item.top < view.bottom - 1)
          ).length
        }, end)
        expect(cut, `${strip} cuts no row at its ${end}`).toBe(0)
      }
    }
  })

  test(`${name} composer keeps Send reachable in the smallest window`, async ({ page }) => {
    await openComposer(page, id)
    await stubFileStore(page)
    await replyTo(page, message)
    // The window's minimum size.
    await page.locator('[data-native-chat-root]').evaluate((root: HTMLElement) => {
      let frame = root
      while (!/\bh-\[/.test(frame.className) && !frame.getAttribute('style')?.includes('height')) {
        frame = frame.parentElement!
      }
      Object.assign(frame.style, {
        width: '600px',
        height: '400px',
        overflow: 'hidden'
      })
    })
    await attachImages(page, 10)
    await attachFiles(page, bot)
    await pasteAtEnd(page, Array.from({ length: 12 }, (_, line) => `Line ${line + 1}`).join('\n'))
    const send = page.locator(`${card} button`).last()
    await expect
      .poll(() =>
        send.evaluate((button) => {
          // Only what the user can scroll counts: a clipped box also scrolls from code.
          for (let box = button.parentElement; box; box = box.parentElement) {
            if (/auto|scroll/.test(getComputedStyle(box).overflowY)) {
              box.scrollTop = box.scrollHeight
            }
          }
          const rect = button.getBoundingClientRect()
          const pane = button.closest('[data-native-chat-root]')!.getBoundingClientRect()
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          return rect.top >= pane.top && rect.bottom <= pane.bottom && button.contains(hit)
        })
      )
      .toBe(true)
  })
}
