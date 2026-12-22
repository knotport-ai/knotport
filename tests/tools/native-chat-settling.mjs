// Start pnpm dev:fixtures, then run node tests/tools/native-chat-settling.mjs [baseUrl] [shotDir].
// A reader who left the end keeps seeing the transcript when a long turn folds beneath them.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const base = process.argv[2] ?? 'http://127.0.0.1:5173'
const shots = process.argv[3]
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })

async function check(name, { type, clearQueue }) {
  const page = await browser.newPage({ viewport: { width: 1240, height: 820 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${base}/fixtures.html?worker=1`)
  await page.waitForFunction(() => window.__knotportComponentFixtureHost)
  await page.evaluate(() =>
    window.__knotportComponentFixtureHost.render(
      'native-chat/viewport/virtualization/NativeChatStreaming:settling',
      'light'
    )
  )
  const scroller = page.locator('[data-native-chat-scroll]').first()
  await scroller.getByText('Step 40.', { exact: false }).waitFor()
  await page.locator('[data-queued-message-id="next"]').waitFor()
  await page.waitForFunction(() => {
    const s = document.querySelector('[data-native-chat-scroll]')
    return s.scrollHeight > 4000 && s.scrollHeight - s.scrollTop - s.clientHeight < 1
  })
  const box = await scroller.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -200)
  await page.waitForFunction(() => {
    const s = document.querySelector('[data-native-chat-scroll]')
    return s.scrollHeight - s.scrollTop - s.clientHeight > 150
  })
  // Leave the wheel gesture, and any hold it could start, behind.
  await page.waitForTimeout(700)
  const read = () =>
    scroller.evaluate((s) => {
      const view = s.getBoundingClientRect()
      const room = Number.parseFloat(s.style.paddingBottom) || 0
      const visible = [...s.querySelectorAll('[data-native-chat-row-key]')].filter((row) => {
        const rect = row.getBoundingClientRect()
        return rect.height > 0 && rect.bottom > view.top && rect.top < view.bottom
      })
      return {
        top: s.scrollTop,
        height: s.clientHeight,
        content: s.scrollHeight - room,
        room,
        visibleRows: visible.length,
        jump: document.querySelector('[data-native-chat-jump-latest]')?.dataset.shown === 'true'
      }
    })
  const before = await read()
  if (type) {
    await page.locator('[contenteditable=true]:visible').last().focus()
    await page.keyboard.insertText('a')
  }
  // An unbounded reserve can block the page for good, which also stalls browser.close().
  const blocked = setTimeout(() => {
    console.error(`${name}: the page stopped responding`)
    process.exit(1)
  }, 20_000)
  await page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent('fixture-settle-turn', { detail })),
    { clearQueue }
  )
  // Wait past the hold, the fold and the queue's exit animation.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1500)))
  clearTimeout(blocked)
  await scroller.getByText('Build 2 is ready for release.').waitFor({ state: 'attached' })
  const after = await read()
  console.log(name, { before, after })
  if (shots) {
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `${name}.png`) })
  }
  await page.close()
  assert.deepEqual(errors, [])
  assert.ok(after.content < before.top, 'the turn folded past the reading position')
  assert.ok(after.visibleRows > 0, 'the transcript is still in view')
  assert.ok(after.room < after.height)
  const fromEnd = Math.abs(after.content - after.height - after.top)
  assert.ok(fromEnd <= 4 || after.jump, 'Jump to latest shows away from the content end')
}

try {
  await check('typing', { type: true, clearQueue: false })
  await check('queue-clears', { type: false, clearQueue: true })
} finally {
  await browser.close()
}
