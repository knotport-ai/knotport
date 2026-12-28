import { expect, test } from '@playwright/test'
import { RICH_COPY_EMAIL as MAIL } from '../../src/shared/native-chat/copy/rich-copy-email.test-fixture'
import { ChatCopyPage, count, expectClean, say } from './chat-copy-page'

// The first page of a run waits for the whole fixture to compile.
test.describe.configure({ timeout: 120_000 })

const draftOf = (body: string, fence = 'draft'): string => `\`\`\`${fence}\n${body}\n\`\`\``

type Pasted = Awaited<ReturnType<ChatCopyPage['pasted']>>

function expectMail({ text, html, raw }: Pasted): void {
  expect(text).toBe(MAIL)
  expect(['p', 'ol', 'li', 'br'].map((tag) => count(html, tag))).toEqual([6, 2, 5, 1])
  expectClean(raw)
}

for (const theme of ['light', 'dark'] as const) {
  test(`copies a draft from its button and by hand, in ${theme}`, async ({ page }) => {
    const chat = new ChatCopyPage(page)
    await chat.open(theme)
    await chat.show([say(`A reply to Avery:\n\n${draftOf(MAIL)}\n\nThe date is still open.`)])
    const draft = page.locator('[data-native-chat-draft]')
    await expect(draft).toHaveCount(1)
    await expect(draft.getByText('Draft', { exact: true })).toBeVisible()
    // Borderless: only its surface sets it apart.
    expect(
      await draft.evaluate((element) => {
        const { borderTopWidth, boxShadow } = getComputedStyle(element)
        return [borderTopWidth, boxShadow]
      })
    ).toEqual(['0px', 'none'])

    const button = draft.getByRole('button', { name: 'Copy draft' })
    const before = await draft.boundingBox()
    await button.click()
    await expect(draft.getByRole('status')).toHaveText('Copied')
    const clicked = await chat.pasted()
    expectMail(clicked)
    expect(await draft.boundingBox()).toEqual(before)

    // Dragging over the same words gives the same two formats.
    await chat.dragWords('Hi Avery,', 'Mira')
    expect(await chat.copy()).toMatchObject({ text: clicked.text, html: clicked.html })
    // The label and the button never travel with the words around them.
    await chat.dragWords('A reply to Avery:', 'The date is still open.')
    expect((await chat.copy()).text).toBe(`A reply to Avery:\n\n${MAIL}\n\nThe date is still open.`)
  })
}

test('holds the draft still, and its button back, until the fence closes', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  const full = `A reply to Avery:\n\n${draftOf(MAIL)}\n\nThe date is still open.`
  const upTo = (length: number) =>
    chat.show([say('Draft a reply, please.', 'user'), say(full.slice(0, length))], {
      working: true
    })
  const button = page.getByRole('button', { name: 'Copy draft' })
  const opened = full.indexOf(MAIL)
  await upTo(opened + 40)
  await expect(button).toBeDisabled()

  // Every frame until the end: the first words of the mail never move against the draft's top.
  await page.evaluate(() => {
    const offsets = new Set<number>()
    const heights = new Set<number>()
    Reflect.set(window, 'draftOffsets', { offsets, heights })
    const sample = (): void => {
      const draft = document.querySelector('[data-native-chat-draft]')
      const words = draft?.querySelector('p')
      if (draft && words) {
        const top = draft.getBoundingClientRect().top
        offsets.add(Math.round(words.getBoundingClientRect().top - top))
        heights.add(Math.round(draft.firstElementChild!.getBoundingClientRect().height))
      }
      requestAnimationFrame(sample)
    }
    sample()
  })
  for (const part of [0.3, 0.6, 0.9]) {
    await upTo(Math.round(opened + MAIL.length * part))
    await expect(button).toBeDisabled()
  }
  // A closing fence is one once its line ends; until then more of it could follow.
  await upTo(opened + MAIL.length + 5)
  await expect(button).toBeEnabled()
  await upTo(full.length)
  await expect(button).toBeEnabled()
  await chat.show([say('Draft a reply, please.', 'user'), say(full)])
  await expect(button).toBeEnabled()
  const seen = await page.evaluate(() => {
    const { offsets, heights } = Reflect.get(window, 'draftOffsets')
    return { offsets: [...offsets], heights: [...heights] }
  })
  expect(seen.offsets).toHaveLength(1)
  expect(seen.heights).toHaveLength(1)
  await button.click()
  await expect(page.getByRole('status').filter({ hasText: 'Copied' })).toHaveCount(1)
  expectMail(await chat.pasted())
})

test('leaves a draft fence as code outside the top level of a reply', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  const nested = `1. In a list\n\n   ${draftOf('Listed words').replaceAll('\n', '\n   ')}`
  await chat.show([
    say(draftOf('My own words'), 'user'),
    say(`${draftOf('Dear team,', 'email')}\n\n${nested}`)
  ])
  await expect(page.locator('[data-native-chat-draft]')).toHaveCount(1)
  await expect(page.locator('[data-native-chat-draft]')).toContainText('Dear team,')
  await expect(page.locator('pre', { hasText: 'Listed words' })).toBeVisible()
  await expect(page.locator('pre', { hasText: 'My own words' })).toBeVisible()
})

test('copies a whole quote from the menu, and shows no button on it', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([
    say(
      `Here is the reply:\n\n${MAIL.replace(/^/gm, '> ')}\n\nShall I send it?\n\n> [!NOTE]\n> A note, not a quote.`
    )
  ])
  await expect(page.locator('blockquote').first().getByRole('button')).toHaveCount(0)
  const row = page.getByRole('menuitem', { name: 'Copy quote' })
  await page.evaluate(() => navigator.clipboard.writeText('other'))
  await chat.openMenu('What has to happen')
  await expect(row).toHaveCount(1)
  await chat.pick('Copy quote')
  await expect(async () => expectMail(await chat.pasted())).toPass({ timeout: 10_000 })

  for (const words of ['Shall I send it?', 'A note, not a quote.']) {
    await chat.openMenu(words)
    await expect(page.getByRole('menuitem', { name: 'Copy message' })).toHaveCount(1)
    await expect(row).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
})

test('copies the same from the menu and on select as from the keyboard', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  const messages = [say('Plan:\n\n1. One **bold** step\n2. Another step\n\nDone.')]
  await chat.show(messages)
  await chat.dragWords('Plan:', 'Done.')
  const typed = await chat.copy()
  expect(typed.taken).toBe(true)

  const expectSame = () =>
    expect(async () => {
      const { text, html } = await chat.pasted()
      expect({ text, html }).toEqual({ text: typed.text, html: typed.html })
    }).toPass({ timeout: 10_000 })

  await page.evaluate(() => navigator.clipboard.writeText('other'))
  await chat.openMenu('Another')
  await chat.pick(/^Copy ?(?:\u2318|Ctrl)/)
  await expectSame()

  await page.evaluate(() => navigator.clipboard.writeText('other'))
  await chat.show(messages, { copyOnSelect: true })
  await chat.dragWords('Plan:', 'Done.')
  await expectSame()
})

test('keeps what other copy actions write', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  const source = 'Run **this**:\n\n```sh\nls -la\n```'
  await chat.show([say(source)])
  // A copy button writes its own words even while the reader has others selected.
  await chat.dragWords('Run', 'this')
  await page.getByRole('button', { name: 'Copy message' }).click()
  await expect(async () => expect((await chat.pasted()).text).toBe(source)).toPass({
    timeout: 10_000
  })
  expect((await chat.pasted()).html).toBe('')
  await page.locator('pre').hover()
  await page.getByRole('button', { name: 'Copy code' }).click()
  await expect(async () => expect((await chat.pasted()).text).toBe('ls -la\n')).toPass({
    timeout: 10_000
  })
})

test('writes the words of a copy button, never the selection, where the page may not use the clipboard', async ({
  page
}) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  const source = `First line\n\n${draftOf('Dear team,\n\n- one\n- two')}`
  await chat.show([say(source)])
  await chat.dragWords('First line')
  await page.getByRole('button', { name: 'Copy message' }).click()
  await expect(async () => expect((await chat.pasted()).text).toBe(source)).toPass({
    timeout: 10_000
  })
  expect((await chat.pasted()).html).toBe('')

  await chat.dragWords('First line')
  await page.getByRole('button', { name: 'Copy draft' }).click()
  await expect(async () => {
    expect(await chat.pasted()).toMatchObject({
      text: 'Dear team,\n\n- one\n- two',
      html: '<p>Dear team,</p><ul><li>one</li><li>two</li></ul>'
    })
  }).toPass({ timeout: 10_000 })
})
