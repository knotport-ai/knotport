import { expect, test } from '@playwright/test'
import { RICH_COPY_EMAIL as MAIL } from '../../src/shared/native-chat/copy/rich-copy-email.test-fixture'
import { ChatCopyPage, count, expectClean, say } from './chat-copy-page'

// The first page of a run waits for the whole fixture to compile.
test.describe.configure({ timeout: 120_000 })

const QUOTED = MAIL.replace(/^/gm, '> ')
const [GREETING] = MAIL.split('\n')
const SIGNATURE = 'Mira'

type Copied = Awaited<ReturnType<ChatCopyPage['copy']>>

function expectMail({ text, html, raw, taken }: Copied): void {
  expect(taken).toBe(true)
  expect(text).toBe(MAIL)
  expect(text.match(/^\d+\. /gm)).toHaveLength(5)
  expect(text.match(/^$/gm)).toHaveLength(7)
  expect(text.endsWith('\n\nBest,\nMira')).toBe(true)
  expect(['p', 'ol', 'li', 'br'].map((tag) => count(html, tag))).toEqual([6, 2, 5, 1])
  expectClean(raw)
}

for (const theme of ['light', 'dark'] as const) {
  test(`copies a dragged mail the same way whichever way it is dragged, in ${theme}`, async ({
    page
  }) => {
    const chat = new ChatCopyPage(page)
    await chat.open(theme)
    await chat.show([say(`Here is the reply:\n\n${QUOTED}\n\nShall I send it?`)])
    const start = await chat.pointAt(GREETING, 'start')
    const end = await chat.pointAt(SIGNATURE, 'end')
    const quote = (await page.locator('blockquote').boundingBox())!

    // From the empty left edge beside the first line, past the end of the last.
    await chat.drag({ x: quote.x - 8, y: start.y }, { x: quote.x + quote.width - 4, y: end.y })
    expectMail(await chat.copy())
    await chat.drag(start, end)
    expectMail(await chat.copy())
    await chat.drag(end, start)
    expectMail(await chat.copy())
  })
}

test('keeps the quote around a mail copied with the words beside it', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([say(`Here is the reply:\n\n${QUOTED}\n\nShall I send it?`)])
  await chat.dragWords('Here is the reply:', 'Shall I send it?')
  const { text, html, raw } = await chat.copy()
  expect(text).toBe(`Here is the reply:\n\n${MAIL}\n\nShall I send it?`)
  expect(html).toMatch(/^<p>Here is the reply:<\/p><blockquote><p>Hi Avery,<\/p>/)
  expect(html).toMatch(/<\/blockquote><p>Shall I send it\?<\/p>$/)
  expectClean(raw)
})

test('copies words of one item, and a triple-clicked item, without number or list', async ({
  page
}) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([
    say(`Two things:\n\n1. First **bold** step\n2. Second step here\n3. Third step\n\nDone.`)
  ])
  await chat.dragWords('Second step')
  expect(await chat.copy()).toMatchObject({ taken: true, text: 'Second step', html: 'Second step' })

  const item = await chat.pointAt('Second step here', 'start')
  await page.mouse.click(item.x + 20, item.y, { clickCount: 3 })
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: 'Second step here',
    html: 'Second step here'
  })

  const paragraph = await chat.pointAt('Two things:', 'start')
  await page.mouse.click(paragraph.x + 20, paragraph.y, { clickCount: 3 })
  expect(await chat.copy()).toMatchObject({ taken: true, text: 'Two things:', html: 'Two things:' })
})

test('numbers whole items only, and restarts where the numbers do', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([say(`1. First one\n2. Second one\n3. Third one\n\nThen:\n\n1. Alpha\n4. Delta`)])
  await chat.dragWords('one', 'Second one')
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: 'one\n\n2. Second one',
    html: '<p>one</p><ol start="2"><li>Second one</li></ol>'
  })
  await chat.dragWords('Second one', 'Third one')
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: '2. Second one\n3. Third one',
    html: '<ol start="2"><li>Second one</li><li>Third one</li></ol>'
  })
  await chat.dragWords('Alpha', 'Delta')
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: '1. Alpha\n4. Delta',
    html: '<ol start="1"><li>Alpha</li></ol><ol start="4"><li>Delta</li></ol>'
  })
})

test('writes nested lists, items of several paragraphs, and tasks as they read', async ({
  page
}) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([
    say(
      '1. Outer **bold** and [a link](https://example.com/a?b=1&c=2)\n   - Inner one\n   - Inner two\n2. Two paragraphs\n\n   Second paragraph\n\n- [x] Finished\n- [ ] Open'
    )
  ])
  await chat.dragWords('Outer', 'Open')
  const { text, html, raw } = await chat.copy()
  expect(text).toBe(
    '1. Outer bold and a link\n   - Inner one\n   - Inner two\n2. Two paragraphs\n\n   Second paragraph\n\n- [x] Finished\n- [ ] Open'
  )
  expect(html).toContain(
    'Outer <strong>bold</strong> and <a href="https://example.com/a?b=1&amp;c=2">a link</a>'
  )
  expect(html).toContain('<ul><li>Inner one</li><li>Inner two</li></ul>')
  expect(html).toContain('<p>Two paragraphs</p><p>Second paragraph</p>')
  expectClean(raw)
})

test('copies code letter for letter and a table as cells', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  const long = `const wide = '${'word '.repeat(40)}end'`
  await chat.show([
    say(
      `Before\n\n\`\`\`ts\nif (ok) {\n  run( )\n}\n\n${long}\n\`\`\`\n\n| Name | Size |\n| --- | ---: |\n| Disk | 20 GB |\n| Fan | |\n\nAfter`
    )
  ])
  // Coloring replaces the drawn code, which would move a selection already made in it.
  await expect(page.locator('pre [style*="--syntax"]').first()).toBeVisible()
  await chat.dragWords('Before', 'After')
  const { text, html, raw } = await chat.copy()
  expect(text).toBe(
    `Before\n\nif (ok) {\n  run( )\n}\n\n${long}\n\nName\tSize\nDisk\t20 GB\nFan\t\n\nAfter`
  )
  expect(html).toContain(`<pre><code>if (ok) {\n  run( )\n}\n\n${long}\n</code></pre>`)
  expect(html).toContain('<table border="1" cellpadding="4"><thead><tr><th>Name</th>')
  expect(html).toContain('<td align="right">20 GB</td>')
  expect(count(html, 'td')).toBe(4)
  expectClean(raw)

  await chat.dragWords('run', 'run')
  expect(await chat.copy()).toMatchObject({ text: 'run', html: '<code>run</code>' })
  await chat.dragWords('Disk', 'GB')
  expect((await chat.copy()).text).toBe('Disk\t20 GB')
})

test('copies formulas as TeX, alone and among words', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([
    say(
      'The energy is $E = mc^2$ at rest.\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\n\nThat is all.'
    )
  ])
  await chat.dragWords('The energy is', 'That is all.')
  const { text, html, raw } = await chat.copy()
  expect(text).toBe(
    'The energy is $E = mc^2$ at rest.\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\n\nThat is all.'
  )
  expect(html).toContain('<p>The energy is $E = mc^2$ at rest.</p>')
  expect(html).not.toMatch(/katex|<math|mord/i)
  expectClean(raw)
})

test('copies only what was said across messages', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show(
    [
      say('Is the report ready?', 'user'),
      say('**Checking**\n\nThe report was due today.', 'reasoning'),
      say('Let me look.'),
      {
        role: 'assistant',
        blocks: [
          { type: 'tool-call', name: 'Bash', state: 'completed', input: { command: 'ls reports' } },
          { type: 'tool-result', output: 'report.pdf' }
        ]
      },
      say(
        'Yes. See [the file](file:///example/workspace/report.pdf) or [the page](https://example.com/r).'
      ),
      say('Thanks, sending it.', 'user')
    ],
    { workedSeconds: 8 }
  )
  await expect(page.getByText('Worked for')).toBeVisible()
  await chat.dragWords('Is the report ready?', 'Thanks, sending it.')
  // The browser's own copy would hold the line between the messages too. The words before the steps
  // are folded away under it.
  expect(await chat.nativeText()).toContain('Worked for')
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: 'Is the report ready?\n\nYes. See the file or the page.\n\nThanks, sending it.',
    raw: '<p>Is the report ready?</p><p>Yes. See the file or <a href="https://example.com/r">the page</a>.</p><p>Thanks, sending it.</p>'
  })
})

for (const { turn, scene, line } of [
  { turn: 'ended without steps', scene: { workedSeconds: 8 }, line: 'Worked for' },
  { turn: 'is still running', scene: { working: true }, line: 'Working for' }
]) {
  test(`leaves out the time above the reply of a turn that ${turn}`, async ({ page }) => {
    const chat = new ChatCopyPage(page)
    await chat.open()
    await chat.show([say('Is the report ready?', 'user'), say('Yes, it is.')], scene)
    await expect(page.locator('[data-native-chat-turn-status]')).toContainText(line)
    await chat.dragWords('Is the report ready?', 'Yes, it is.')
    expect(await chat.nativeText()).toContain(line)
    expect(await chat.copy()).toMatchObject({
      taken: true,
      text: 'Is the report ready?\n\nYes, it is.',
      raw: '<p>Is the report ready?</p><p>Yes, it is.</p>'
    })
  })
}

test('leaves out the lines of an opened turn that say what its steps did', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show(
    [
      say('Is the report ready?', 'user'),
      say('Let me look.'),
      {
        role: 'assistant',
        blocks: [
          { type: 'tool-call', name: 'Bash', state: 'completed', input: { command: 'ls reports' } },
          { type: 'tool-result', output: 'report.pdf' }
        ]
      },
      say('Yes, it is.')
    ],
    { workedSeconds: 8 }
  )
  await page.locator('[data-native-chat-turn-status]').click()
  await expect(page.locator('[data-native-chat-tool-run-state]')).toContainText('Ran 1 command')
  await chat.dragWords('Is the report ready?', 'Yes, it is.')
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: 'Is the report ready?\n\nLet me look.\n\nYes, it is.',
    raw: '<p>Is the report ready?</p><p>Let me look.</p><p>Yes, it is.</p>'
  })
})
