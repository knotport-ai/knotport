import { expect, test } from '@playwright/test'
import { ChatCopyPage, expectClean, say } from './chat-copy-page'

// The first page of a run waits for the whole fixture to compile.
test.describe.configure({ timeout: 120_000 })

const CHART =
  '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40"/></svg>'

const block = (body: string): string => `\`\`\`kp-ui\n${body}\n\`\`\``

test('copies what a visual block says, and none of its controls or hidden parts', async ({
  page
}) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([
    say(
      `Look:\n\n${block(
        [
          '<State v={4} name="typed" ok={true} />',
          '<Heading level={2}>The plan</Heading>',
          '<Text>First **bold** line\nand _soft_ ~~old~~ `code`</Text>',
          '<Tabs><Tab label="One"><Text>Shown page</Text></Tab><Tab label="Two"><Text>Hidden page</Text></Tab></Tabs>',
          '<Accordion><Section title="Closed"><Text>Folded words</Text></Section><Section title="Opened" open><Text>Unfolded words</Text></Section></Accordion>',
          '<Slider label="Speed" bind="v" min={0} max={9} />',
          '<Input bind="name" label="Name" />',
          '<Checkbox bind="ok" label="Ready to send" hint="Tests pass" />',
          '<Button tone="primary" action="go" send={{ v: v }}>Use this</Button>',
          '<Diff file="a.ts" from={42}>\n const a = 1\n-old()\n+fresh()\n</Diff>'
        ].join('\n')
      )}\n\nDone.`
    )
  ])
  await chat.dragWords('Look:', 'Done.')
  const { text, html, raw, taken } = await chat.copy()
  expect(taken).toBe(true)
  expect(text).toBe(
    'Look:\n\nThe plan\nFirst bold line\nand soft old code\nShown page\nUnfolded words\nReady to send\n\na.ts\n const a = 1\n-old()\n+fresh()\n\nDone.'
  )
  expect(html).toContain('First <strong>bold</strong> line<br>and <em>soft</em> <del>old</del>')
  expectClean(raw)

  // Caught while it still folds away, the section's words are already gone.
  await page.getByRole('button', { name: 'Opened' }).click()
  await chat.dragWords('Look:', 'Done.')
  expect((await chat.copy()).text).not.toContain('Unfolded words')

  // A field inside the chat keeps its own copy.
  const field = page.getByRole('textbox', { name: 'Name' })
  await field.selectText()
  expect(await chat.copy()).toMatchObject({ text: 'typed', html: '' })
})

test('keeps web pictures, and only the words of one from this computer', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await page.route('https://example.com/chart.png', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: CHART })
  )
  await chat.show([
    say(
      'See ![A chart](https://example.com/chart.png) here.\n\nAnd ![A local plan](file:///example/workspace/plan.png) there.'
    )
  ])
  await chat.dragWords('See', 'there.')
  // Until the reader loads it, a picture is its words: a paste must not load it for them.
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: 'See here.\n\nAnd there.',
    html: '<p>See A chart here.</p><p>And A local plan there.</p>'
  })
  await page.getByRole('button', { name: 'Load image' }).click()
  await expect(page.locator('img[alt="A chart"]')).toBeVisible()
  await chat.dragWords('See', 'there.')
  const { html, raw } = await chat.copy()
  expect(html).toContain('<img src="https://example.com/chart.png" alt="A chart">')
  expectClean(raw)

  // One attached on GitHub loads on its own, in a link and not in a button.
  const attached = 'https://github.com/user-attachments/assets/1234'
  await page.route(attached, (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: CHART })
  )
  await chat.show([say(`See ![A screenshot](${attached}) here.`)])
  await expect(page.locator('img[alt="A screenshot"]')).toBeVisible()
  await chat.dragWords('See', 'here.')
  expect((await chat.copy()).html).toBe(
    `See <a href="${attached}"><img src="${attached}" alt="A screenshot"></a> here.`
  )
})

test('names a picture that cannot travel only while its name is what the reader sees', async ({
  page
}) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  const drawing =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  await chat.show([
    say(
      `See ![A drawn plan](${drawing}) here.\n\n![](${drawing})\n\nAnd ![A local plan](file:///example/workspace/plan.png) there.`
    )
  ])
  await expect(page.locator('img[alt="A drawn plan"]')).toBeVisible()
  await chat.dragWords('See', 'there.')
  // The last one cannot be drawn here, so its name is what the page shows for it.
  expect(await chat.nativeText()).toContain('A local plan')
  expect(await chat.nativeText()).not.toContain('A drawn plan')
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: 'See here.\n\nAnd there.',
    raw: '<p>See here.</p><p>And A local plan there.</p>'
  })
})

test('never leaves a copy that takes in a secret to the browser', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([say('Before the card.', 'user'), say('After the card.')])
  // Selectable, unlike the card that shows one today, so only the copy itself can keep it back.
  await page
    .locator('[data-native-chat-scroll] [data-markdown-variant]')
    .last()
    .evaluate((reply) => {
      reply.insertAdjacentHTML(
        'beforebegin',
        '<div data-rows></div><div data-native-chat-secret><p>Webhook <code>key-one</code></p></div><p data-notice>A notice</p>'
      )
      const rows = document.querySelector('[data-rows]')!.attachShadow({ mode: 'open' })
      rows.innerHTML = '<p>A changed row</p>'
    })
  const expected = {
    taken: true,
    text: 'Before the card.\n\nA notice\n\nAfter the card.',
    html: ''
  }
  await chat.dragWords('Before the card.', 'After the card.')
  expect(await chat.nativeText()).toContain('key-one')
  expect(await chat.copy()).toMatchObject(expected)

  // One that starts in a tree of its own shows on the page as a caret, but copies all the same.
  await page.evaluate(() => {
    const words = document.querySelector('[data-rows]')!.shadowRoot!.querySelector('p')!.firstChild!
    const replies = document.querySelectorAll('[data-native-chat-scroll] [data-markdown-variant]')
    const last = [...replies].at(-1)!
    getSelection()!.setBaseAndExtent(words, 2, last, last.childNodes.length)
  })
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true)
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: 'A notice\n\nAfter the card.',
    html: ''
  })

  // Where all the rest is prose of the chat, that copies in both formats.
  await page.evaluate(() =>
    document.querySelectorAll('[data-rows], [data-notice]').forEach((part) => part.remove())
  )
  await chat.dragWords('Before the card.', 'After the card.')
  expect(await chat.copy()).toMatchObject({
    taken: true,
    text: 'Before the card.\n\nAfter the card.',
    raw: '<p>Before the card.</p><p>After the card.</p>'
  })
})

test('takes the words of a reply that are still fading in', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const chat = new ChatCopyPage(page)
  await chat.open()
  const words = 'These words arrive one after another and every one of them can be copied.'
  await chat.show([say('Go on.', 'user'), say(words.slice(0, 20))], { working: true })
  await chat.show([say('Go on.', 'user'), say(words)], { working: true })
  await expect(page.getByText('copied.')).toHaveCount(1)
  await chat.selectInside('[data-native-chat-message-author="agent"] [data-markdown-variant]')
  const { text, taken } = await chat.copy()
  expect(taken).toBe(true)
  expect(text).toBe(words)
})

test('leaves the boxes around the chat, and a selection reaching past it, to the browser', async ({
  page
}) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([say('A reply with **bold** words.')])
  const plain = page.getByLabel('Plain paste target')
  await plain.fill('typed here')
  await plain.selectText()
  await page.evaluate(() => Reflect.deleteProperty(window, 'copyTaken'))
  await page.keyboard.press('ControlOrMeta+c')
  expect(await page.evaluate(() => Reflect.get(window, 'copyTaken'))).toBe(false)
  expect(await chat.pasted()).toMatchObject({ text: 'typed here', html: '' })

  const rich = page.getByLabel('Rich paste target')
  await rich.fill('written here')
  await rich.selectText()
  expect(await chat.copy()).toMatchObject({ taken: false, text: 'written here' })

  await page.locator('[data-native-chat-scroll]').click({ position: { x: 5, y: 200 } })
  await page.keyboard.press('ControlOrMeta+a')
  expect((await chat.copy()).taken).toBe(false)
})

test('copies every word a random selection holds, and never one it does not', async ({ page }) => {
  const chat = new ChatCopyPage(page)
  await chat.open()
  await chat.show([
    say('Compare the **two** plans, please.\nBriefly.', 'user'),
    say(
      '## Plans\n\nA paragraph with *soft*, **bold** and `code`,\nover two lines.\n\n1. First item\n2. Second with [a link](https://example.com)\n   - Nested one\n   - Nested two\n5. Fifth item\n\n> Quoted words\n>\n> 1. Quoted item\n\n```ts\nconst a = 1\n\nrun(a)\n```\n\n| Name | Size |\n| --- | --- |\n| Disk | 20 |\n| Fan | |\n\n---\n\nThe end, with \u4e2d\u6587 and \u03bb and \u201cquotes\u201d \ud83d\ude42.'
    ),
    say('Thanks!', 'user')
  ])
  await expect(page.locator('pre [style*="--syntax"]').first()).toBeVisible()
  const { copies, taken, wrong } = await page.evaluate(() => {
    let state = 20260917
    const random = (below: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
      return state % below
    }
    const root = document.querySelector('[data-native-chat-scroll]')!
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const { parentElement } = node
      const isLabel = parentElement!.closest('[data-native-chat-find-skip]') !== null
      if (node instanceof Text && !isLabel && parentElement!.closest('[data-markdown-variant]')) {
        nodes.push(node)
      }
    }
    /** A place in the words, never inside one character. */
    const place = (text: string): number => {
      const at = random(text.length + 1)
      return /[\uDC00-\uDFFF]/.test(text.charAt(at)) ? at - 1 : at
    }
    const letters = (text: string): string => text.replace(/\s+/g, '')
    let copied = { text: '', html: '', taken: false }
    const listen = (event: ClipboardEvent): void => {
      copied = {
        text: event.clipboardData!.getData('text/plain'),
        html: event.clipboardData!.getData('text/html'),
        taken: event.defaultPrevented
      }
    }
    window.addEventListener('copy', listen)
    const selection = getSelection()!
    const wrong: unknown[] = []
    let taken = 0
    let copies = 0
    for (let round = 0; round < 400; round += 1) {
      const [first, last] = [nodes[random(nodes.length)]!, nodes[random(nodes.length)]!]
      selection.setBaseAndExtent(first, place(first.data), last, place(last.data))
      const native = selection.toString()
      if (!native.trim()) {
        continue
      }
      copies += 1
      document.execCommand('copy')
      if (!copied.taken) {
        continue
      }
      taken += 1
      const page = new DOMParser().parseFromString(copied.html, 'text/html')
      const words = letters(page.body.textContent ?? '')
      // The one label a selection crosses that is not the message's: the name of the code's language.
      const expected = letters(native).replace('TypeScript', '')
      const numbersAside = copied.text.replace(/^ *(?:\d+\.|-) /gm, '')
      const attributes = [...page.body.querySelectorAll('*')].flatMap((element) =>
        element.getAttributeNames()
      )
      if (
        words !== expected ||
        letters(numbersAside) !== words ||
        attributes.some((name) => !['href', 'start', 'border', 'cellpadding', 'dir'].includes(name))
      ) {
        wrong.push({ native, ...copied })
      }
    }
    window.removeEventListener('copy', listen)
    return { copies, taken, wrong: wrong.slice(0, 3) }
  })
  expect(wrong).toEqual([])
  expect(copies).toBeGreaterThan(350)
  expect(taken).toBe(copies)
})
