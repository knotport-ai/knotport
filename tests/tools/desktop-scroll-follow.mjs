import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'

// Serve the component fixtures on loopback. All transport and journal data in these pages is synthetic.
const base = new URL(process.argv[2] ?? 'http://127.0.0.1:5173')
assert.equal(base.hostname, '127.0.0.1')
const output = process.argv[3] ?? (await mkdtemp(join(tmpdir(), 'desktop-scroll-follow-')))
await mkdir(output, { recursive: true })
const browser = await chromium.launch()
const variants = {
  direct: [
    'people/ConversationScrollFollow:direct',
    '[data-conversation-transcript-scroll]',
    '[contenteditable=true]:visible',
    'Send message'
  ],
  group: [
    'people/ConversationScrollFollow:group',
    '[data-group-chat-scroll]',
    'textarea:visible',
    'Send message'
  ],
  bot: [
    'native-chat/viewport/virtualization/NativeChatStreaming:sending',
    '[data-native-chat-scroll]',
    '[contenteditable=true]:visible',
    'Send'
  ],
  task: [
    'native-chat/viewport/virtualization/NativeChatStreaming:taskActivity',
    '[data-bot-item-focus-home] [role=region]',
    '[data-bot-item-focus-home] [contenteditable=true]',
    'Comment'
  ]
}
const geometry = []
const settled = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
async function capture(name, theme) {
  const [fixture, scrollSelector, fieldSelector, sendLabel] = variants[name]
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: theme,
    reducedMotion: 'reduce'
  })
  page.on('pageerror', (e) => console.error(name, theme, e.message))
  await page.route('**/*', (r) =>
    new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort()
  )
  const waitOpts = { timeout: 45000 }
  await page.goto(new URL('/fixtures.html?worker=1', base).href, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__knotportComponentFixtureHost, undefined, waitOpts)
  await page.evaluate(
    ({ fixture, theme }) => window.__knotportComponentFixtureHost.render(fixture, theme),
    { fixture, theme }
  )
  const root = page.locator(scrollSelector).first()
  const field = page.locator(fieldSelector).last()
  const send = page.getByRole('button', { name: sendLabel, exact: true }).last()
  await root.waitFor(waitOpts)
  await field.waitFor(waitOpts)
  await page.waitForFunction(
    (s) => {
      const el = document.querySelector(s)
      return (
        el &&
        el.scrollHeight > el.clientHeight + 240 &&
        el.scrollHeight - el.scrollTop - el.clientHeight === 0
      )
    },
    scrollSelector,
    waitOpts
  )
  const rect = await root.boundingBox()
  assert(rect)
  await page.mouse.move(rect.x + 20, rect.y + rect.height / 2)
  await page.mouse.wheel(0, -430)
  await page.waitForFunction(
    (s) => {
      const el = document.querySelector(s)
      return el && el.scrollHeight - el.scrollTop - el.clientHeight > 200
    },
    scrollSelector,
    waitOpts
  )
  const held = await root.evaluate((s) => s.scrollTop)
  if (name === 'direct' || name === 'group') {
    await page.evaluate(() =>
      window.fixtureConversationScroll.append('Synthetic update while you are reading.')
    )
    await root
      .getByText('Synthetic update while you are reading.', { exact: true })
      .waitFor(waitOpts)
    await page.evaluate(settled)
    assert.equal(await root.evaluate((s) => s.scrollTop), held)
  }
  const body = `Verified the ${name === 'task' ? 'task' : 'latest build'}.`
  await field.click()
  await page.keyboard.insertText(body)
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.insertText('The release notes are ready for review.')
  await send.click()
  const outgoing = root.getByText(body, { exact: false }).last()
  await outgoing.waitFor(waitOpts)
  const isConversation = name === 'direct' || name === 'group'
  if (isConversation) {
    const pending = root.locator('[data-message-state="sending"]').filter({ hasText: body })
    await pending.waitFor(waitOpts)
    await page.evaluate(() => window.dispatchEvent(new Event('fixture-acknowledge-send')))
    await pending.waitFor({ ...waitOpts, state: 'detached' })
  }
  if (name === 'bot') {
    await root.getByText('The release is ready for review.', { exact: true }).waitFor(waitOpts)
  }
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(
    (s) => {
      const el = document.querySelector(s)
      return el && el.scrollHeight - el.scrollTop - el.clientHeight === 0
    },
    scrollSelector,
    waitOpts
  )
  await page.evaluate(settled)
  const row = await outgoing.evaluate((e) => {
    const row = e.closest('[data-native-chat-message-id],[data-bot-item-comment-id]') ?? e
    const rect = row.getBoundingClientRect()
    return { top: rect.top, bottom: rect.bottom, tag: row.tagName }
  })
  const composer = await field.evaluate(
    (e) =>
      (
        e.closest(
          '[data-composer-field],[data-native-chat-composer-scope],[data-native-chat-dock]'
        ) ?? e
      ).getBoundingClientRect().top
  )
  const measured = await root.evaluate((e) => {
    const { scrollHeight, scrollTop, clientHeight } = e
    const rect = e.getBoundingClientRect()
    return {
      scrollHeight,
      scrollTop,
      clientHeight,
      distanceFromBottom: scrollHeight - scrollTop - clientHeight,
      viewportTop: rect.top,
      viewportBottom: rect.bottom
    }
  })
  console.log(name, theme, { ...measured, row, composer })
  geometry.push({
    surface: name,
    theme,
    ...measured,
    bubbleTop: row.top,
    bubbleBottom: row.bottom,
    composerTop: composer,
    clearance: composer - row.bottom
  })
  assert.equal(measured.distanceFromBottom, 0)
  assert(row.top >= measured.viewportTop && row.bottom <= measured.viewportBottom)
  assert(row.bottom <= composer - 8)
  const png = PNG.sync.read(
    await page.screenshot({
      path: `${output}/${name}-${theme}.png`,
      animations: 'disabled',
      scale: 'device'
    })
  )
  assert.equal(png.width, 2880)
  assert.equal(png.height, 1800)
  if (isConversation) {
    await page.mouse.move(rect.x + 20, rect.y + rect.height / 2)
    await page.mouse.wheel(0, -450)
    await page.waitForFunction(
      (s) => {
        const el = document.querySelector(s)
        return el && el.scrollHeight - el.scrollTop - el.clientHeight > 200
      },
      scrollSelector,
      waitOpts
    )
    await page.evaluate(() => window.fixtureConversationScroll.select(1))
    await root
      .getByText(/Chat 2 update #/)
      .first()
      .waitFor(waitOpts)
    await page.waitForFunction(
      (s) => {
        const el = document.querySelector(s)
        return el && el.scrollHeight - el.scrollTop - el.clientHeight === 0
      },
      scrollSelector,
      waitOpts
    )
    assert.notEqual(await root.evaluate((e) => e.scrollHeight), measured.scrollHeight)
  }
  await page.close()
}
try {
  const keys = process.argv.slice(4)
  const results = await Promise.allSettled(
    (keys.length ? keys : Object.keys(variants)).map(async (name) => {
      for (const theme of ['dark', 'light']) {
        await capture(name, theme)
      }
    })
  )
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error(result.reason)
    }
  }
  await writeFile(`${output}/geometry.json`, `${JSON.stringify(geometry, null, 2)}\n`)
  if (results.some((r) => r.status === 'rejected')) {
    process.exitCode = 1
  }
} finally {
  await browser.close()
}
