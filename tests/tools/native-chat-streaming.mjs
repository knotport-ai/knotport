import { checkReconnect } from './native-chat-reconnect.mjs'
// Start pnpm dev:fixtures, then run node tests/tools/native-chat-streaming.mjs [baseUrl] [shotDir].
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const base = process.argv[2] ?? 'http://127.0.0.1:5173'
const shots = process.argv[3]
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
const results = []
try {
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({
      viewport: { width: 1240, height: 820 },
      deviceScaleFactor: 2
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${base}/fixtures.html?worker=1`)
    await page.waitForFunction(() => window.__knotportComponentFixtureHost)
    await page.evaluate(
      (mode) =>
        window.__knotportComponentFixtureHost.render(
          'native-chat/viewport/virtualization/NativeChatStreaming:long',
          mode
        ),
      theme
    )
    await page.waitForFunction(() =>
      ['ready', 'error'].includes(document.documentElement.dataset.fixtureState)
    )
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.fixtureError),
      undefined
    )
    const root = page.locator('[data-native-chat-root][data-native-chat-working=true]')
    await root.getByText('I am checking the changes.', { exact: true }).waitFor()
    // A one-message queue stays inline and has no collapsed count.
    await root.locator('[data-native-chat-queue] [data-queued-message-id="next"]').waitFor()
    if (process.argv.includes('--storm')) {
      await checkReconnect(root, theme)
      if (shots && shots !== '--storm') {
        mkdirSync(shots, { recursive: true })
        await page.screenshot({ path: join(shots, `${theme}-storm.png`) })
      }
      await page.close()
      assert.deepEqual(errors, [])
      continue
    }
    const stats = await root.evaluate(async (pane) => {
      const scroller = pane.querySelector('[data-native-chat-scroll]')
      const queue = pane.querySelector('[data-native-chat-queue]')
      const rows = () => [...scroller.querySelectorAll('[data-native-chat-window] > [data-index]')]
      let tail = rows().at(-1)
      let blank = 0,
        empty = 0,
        visible = 0,
        collapsed = 0,
        missingQueue = 0,
        remounts = 0,
        min = Infinity,
        max = 0
      const lengths = new Set()
      for (let tick = 1; tick <= 120; tick++) {
        await new Promise(requestAnimationFrame)
        // Give the dock all the room briefly, then sample the first restored layout
        // before the next ResizeObserver delivery. The last 24 ticks run at full height.
        pane.style.maxHeight = tick <= 96 && (tick - 1) % 12 < 3 ? '120px' : ''
        window.dispatchEvent(new Event('fixture-stream-reply'))
        const view = scroller.getBoundingClientRect()
        const mounted = rows()
        min = Math.min(min, mounted.length)
        max = Math.max(max, mounted.length)
        if (!mounted.length) {
          empty++
        }
        if (mounted.length && mounted.at(-1) !== tail) {
          tail = mounted.at(-1)
          remounts++
        }
        if (view.height === 0) {
          collapsed++
          continue
        }
        visible++
        if (
          !queue.checkVisibility() ||
          !queue.querySelector('[data-queued-message-id="next"]')?.checkVisibility()
        ) {
          missingQueue++
        }
        if (
          !mounted.some((row) => {
            const box = row.getBoundingClientRect()
            return (
              box.bottom > view.top &&
              box.top < view.bottom &&
              box.height > 0 &&
              row.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
              row.innerText.trim()
            )
          })
        ) {
          blank++
        }
        lengths.add(mounted.at(-1)?.innerText.length)
      }
      return {
        visible,
        collapsed,
        empty,
        blank,
        min,
        max,
        remounts,
        missingQueue,
        textLengths: lengths.size,
        tailIndex: Number(rows().at(-1)?.dataset.index)
      }
    })
    await root
      .getByText(/each example uses the new command/)
      .first()
      .waitFor({ timeout: 5000 })
    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.screenshot({ path: join(shots, `${theme}.png`) })
    }
    console.log(theme, stats)
    results.push(stats)
    await page.close()
    assert.deepEqual(errors, [])
  }
} finally {
  await browser.close()
}
for (const stats of results) {
  assert.ok(stats.visible >= 90 && stats.collapsed >= 8)
  assert.ok(stats.tailIndex >= 400 && stats.max < 40 && stats.textLengths >= 3)
  assert.equal(stats.missingQueue, 0)
  assert.equal(stats.blank, 0)
  assert.equal(stats.empty, 0)
  assert.equal(stats.remounts, 0)
}
