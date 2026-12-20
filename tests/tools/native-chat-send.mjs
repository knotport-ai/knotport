// Start pnpm dev:fixtures, then run node tests/tools/native-chat-send.mjs [baseUrl].
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { chromium } from 'playwright-core'

const base = process.argv[2] ?? 'http://127.0.0.1:5173'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
try {
  const page = await browser.newPage({ viewport: { width: 1420, height: 1040 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${base}/fixtures.html?worker=1`)
  await page.waitForFunction(() => window.__knotportComponentFixtureHost)
  await page.evaluate(() =>
    window.__knotportComponentFixtureHost.render(
      'native-chat/viewport/virtualization/NativeChatStreaming:sending',
      'light'
    )
  )
  const root = page.locator('[data-native-chat-scroll]')
  await root.getByText('Your decision: Accept').waitFor()
  await root.locator('a [data-bot-item-status=done]').nth(4).waitFor()
  await root.getByText('Worked for 1m 42s').waitFor()
  await page.locator('[contenteditable=true]:visible').last().click()
  await page.keyboard.insertText('How is the release going?')
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(400)
  const clip = await root.evaluate((s) => {
    const table = s.querySelector('table')
    const card = s.querySelector('[data-bot-decision]')
    const rows = [...s.querySelectorAll('[data-native-chat-window] > [data-index]')].filter(
      (row) => row.getBoundingClientRect().bottom >= table.getBoundingClientRect().top
    )
    const fold = rows.at(-2)
    const prose = rows.at(-3).querySelector('.native-chat-markdown')
    const chips = [...s.querySelectorAll('a [data-bot-item-status=done]')]
    const nodes = [...rows, table, card]
    let glyphs = chips
    let wasPending = false
    const stats = (window.sample = {
      frames: 0,
      refreshes: 0,
      blank: 0,
      remounts: 0,
      glyphRemovals: 0,
      reloads: 0,
      reversals: 0,
      missing: 0,
      positions: [],
      wait: 0
    })
    s.addEventListener(
      'load',
      (e) => {
        if (e.target instanceof HTMLImageElement && rows.some((row) => row.contains(e.target))) {
          stats.reloads++
        }
      },
      true
    )
    const top = (e) => Math.round(e.getBoundingClientRect().top)
    const bottom = (e) => Math.floor(e.getBoundingClientRect().bottom)
    window.bands = () => [top(table), bottom(prose), top(fold), bottom(card)]
    const first = window.bands()
    const start = performance.now()
    function tick() {
      const pending =
        s.querySelectorAll('a[role=link] [data-bot-item-status=done]').length < chips.length
      if (pending && !wasPending) {
        stats.refreshes++
      }
      wasPending = pending
      const bands = window.bands()
      const last = stats.positions.at(-1)
      const scroll = s.scrollTop
      if (!last || last.scroll !== scroll || last.bands.some((v, i) => bands[i] !== v)) {
        if (last && (bands[0] > last.bands[0] || bands[2] > last.bands[2])) {
          stats.reversals++
        }
        stats.positions.push({ scroll, bands })
      }
      stats.remounts += nodes.filter((n) => !n.isConnected).length
      stats.glyphRemovals += glyphs.filter((n) => !n.isConnected).length
      glyphs = [...s.querySelectorAll('a [data-bot-item-status=done]')]
      if (
        !table.offsetHeight ||
        !card.offsetHeight ||
        rows.some((row) => !row.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
      ) {
        stats.blank++
      }
      if (s.querySelectorAll('[data-bot-item-status=done]').length < chips.length) {
        stats.missing++
      }
      if (s.innerText.includes('Waiting for Codex')) {
        stats.wait = performance.now() - start
      }
      stats.frames++
      requestAnimationFrame(tick)
    }
    tick()
    // Inset past the antialiased edges of the rounded card.
    const box = card.getBoundingClientRect()
    return {
      x: Math.ceil(box.left) + 3,
      y: Math.ceil(s.getBoundingClientRect().top),
      width: Math.floor(box.width) - 7,
      height: first[3] - Math.ceil(s.getBoundingClientRect().top)
    }
  })
  // Follow the content through intentional bottom-follow scrolls. The old response's
  // action strip retires at first output, so measure the two regions on either side.
  const capture = async () => {
    const before = await page.evaluate(() => window.bands())
    const png = await page.screenshot({ clip })
    const after = await page.evaluate(() => window.bands())
    return { before, after, png: PNG.sync.read(png) }
  }
  const baseline = await capture()
  const diff = (png, bands) => {
    let changed = 0
    for (const i of [0, 2]) {
      const h = baseline.before[i + 1] - baseline.before[i]
      for (let y = 0; y < h; y++) {
        const a = (baseline.before[i] + y - clip.y) * clip.width * 4
        const b = (bands[i] + y - clip.y) * clip.width * 4
        for (let x = 0; x < clip.width * 4; x += 4) {
          if (baseline.png.data.readUInt32LE(a + x) !== png.data.readUInt32LE(b + x)) {
            changed++
          }
        }
      }
    }
    return changed
  }
  await page.keyboard.press('Enter')
  const frames = []
  for (;;) {
    await page.evaluate(() => new Promise(requestAnimationFrame))
    const { png, before, after } = await capture()
    frames.push(Math.min(diff(png, before), diff(png, after)))

    if (await root.getByText('The release is ready for review.', { exact: true }).isVisible()) {
      break
    }
    assert.ok(frames.length < 240)
  }
  const stats = await page.evaluate(() => window.sample)
  console.log({
    ...stats,
    positions: stats.positions.map(({ scroll, bands }) => [scroll, ...bands]),
    samples: frames.length,
    changed: frames.filter(Boolean).length,
    max: Math.max(...frames),
    total: frames.reduce((a, b) => a + b, 0)
  })
  assert.deepEqual(errors, [])
  assert.ok(stats.wait >= 3000 && frames.length >= 20)
  assert.equal(stats.refreshes, 3)
  assert.equal(stats.blank, 0)
  assert.equal(stats.remounts, 0)
  assert.equal(stats.glyphRemovals, 0)
  assert.equal(stats.missing, 0)
  assert.equal(stats.reversals, 0)
  const [initial] = stats.positions
  for (const { scroll, bands } of stats.positions) {
    assert.equal(scroll - initial.scroll, initial.bands[0] - bands[0])
    assert.equal(bands[1] - bands[0], initial.bands[1] - initial.bands[0])
    assert.equal(bands[3] - bands[2], initial.bands[3] - initial.bands[2])
  }
  assert.equal(stats.reloads, 0)
  assert.equal(Math.max(...frames), 0)
} finally {
  await browser.close()
}
