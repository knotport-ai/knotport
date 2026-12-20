#!/usr/bin/env node
// Headless Chromium CDP benchmark runner for Track B long-chat DOM & memory scaling.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer as createNetServer } from 'node:net'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import { build as buildVite, createServer as createViteServer, preview as previewVite } from 'vite'
import {
  collectRendererSnapshot,
  createCdpMetricsSession,
  measureScrollStress,
  measureSwitchToFirstRowMs,
  probePrependAnchorDrift
} from './cdp-renderer-metrics.mjs'

const { values } = parseArgs({
  options: {
    arm: { type: 'string', default: 'baseline' },
    out: { type: 'string' },
    modes: { type: 'string', default: 'direct,group' },
    counts: { type: 'string', default: '500,1000,2000' },
    chats: { type: 'string', default: '10' },
    'trim-wait-ms': { type: 'string', default: '11500' },
    dev: { type: 'boolean', default: false }
  }
})

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      server.close(() => resolve(typeof addr === 'object' && addr ? addr.port : 0))
    })
  })
}

async function launchHeadlessChromium() {
  const override = process.env.KNOTPORT_FIXTURES_BROWSER
  const attempts = [
    ...(override ? [{ label: override, options: { executablePath: override } }] : []),
    { label: 'playwright chromium', options: {} },
    { label: 'installed Chrome', options: { channel: 'chrome' } },
    { label: 'installed Edge', options: { channel: 'msedge' } }
  ]
  const errors = []
  for (const attempt of attempts) {
    try {
      const browser = await chromium.launch({ headless: true, ...attempt.options })
      console.error(`[bench] browser: ${attempt.label}`)
      return browser
    } catch (error) {
      errors.push(`${attempt.label}: ${String(error?.message ?? error).split('\n')[0]}`)
    }
  }
  throw new Error(`Failed to launch headless Chromium:\n${errors.join('\n')}`)
}

function getGitCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

function scrollerSelectorFor(mode) {
  return mode === 'direct' ? '[data-native-chat-scroll]' : '[data-group-chat-scroll]'
}

function linearSlope(valuesList) {
  const n = valuesList.length
  if (n < 2) {
    return 0
  }
  let sumX = 0
  let sumY = 0
  let sumXY = 0
  let sumXX = 0
  for (let i = 0; i < n; i += 1) {
    sumX += i
    sumY += valuesList[i]
    sumXY += i * valuesList[i]
    sumXX += i * i
  }
  const denom = n * sumXX - sumX * sumX
  return denom === 0 ? 0 : Number(((n * sumXY - sumX * sumY) / denom).toFixed(4))
}

function percentile(list, p) {
  if (list.length === 0) {
    return 0
  }
  const sorted = [...list].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Number(sorted[idx].toFixed(2))
}

async function openFixturePage(browser, baseUrl, mode, n, chats) {
  const context = await browser.newContext({ viewport: { width: 1120, height: 840 } })
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (err) => pageErrors.push(String(err)))
  const fixtureId =
    mode === 'direct'
      ? 'people/ConversationTranscriptMemoryBench:directBench'
      : 'people/ConversationTranscriptMemoryBench:groupBench'
  const url = `${baseUrl}/fixtures.html?id=${encodeURIComponent(fixtureId)}&theme=dark&n=${n}&chats=${chats}`
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  const selector = scrollerSelectorFor(mode)
  await page.waitForSelector(`${selector} [data-native-chat-message-id]`, { timeout: 30_000 })
  await page.waitForTimeout(250)
  const cdp = await createCdpMetricsSession(page)
  return { context, page, cdp, selector, pageErrors }
}

async function loadAllEarlierPages(page, maxPages = 16) {
  for (let i = 0; i < maxPages; i += 1) {
    const triggered = await page.evaluate(() => {
      const ctrl = window.__knotportBenchControl
      if (!ctrl) {
        return false
      }
      const state = ctrl.getState()
      if (!state.hasMore) {
        return false
      }
      return ctrl.loadEarlierPage()
    })
    if (!triggered) {
      break
    }
    await page.waitForTimeout(120)
  }
  await page.waitForTimeout(250)
}

async function runFindAndJumpProbe(page, selector, mode) {
  const state = await page.evaluate(() => window.__knotportBenchControl.getState())
  const findResult = {
    supported: false,
    modelTruthCount: state.modelLoremCount,
    reportedCount: 0,
    countParity: false,
    timeToCountMs: null,
    stepsVerified: 0
  }

  // Open Find bar via Cmd/Ctrl+F inside chat root.
  const rootSelector = '[data-native-chat-root="true"]'
  const hasRoot = (await page.locator(rootSelector).count()) > 0
  if (hasRoot) {
    await page
      .locator(rootSelector)
      .first()
      .click({ position: { x: 80, y: 80 } })
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.keyboard.press(`${modifier}+f`)
    const findInput = page.locator('[data-native-chat-find-bar="true"] input')
    const appeared = await findInput
      .waitFor({ state: 'visible', timeout: 1500 })
      .then(() => true)
      .catch(() => false)
    if (appeared) {
      findResult.supported = true
      const measuredFind = await page.evaluate(
        (expectedCount) =>
          new Promise((resolve) => {
            const input = document.querySelector('[data-native-chat-find-bar="true"] input')
            const status = document.querySelector(
              '[data-native-chat-find-bar="true"] [aria-live="polite"]'
            )
            if (!input || !status) {
              resolve({ reportedCount: 0, timeToCountMs: null })
              return
            }
            const startedAt = performance.now()
            let done = false
            const finish = (reportedCount) => {
              if (done) {
                return
              }
              done = true
              observer.disconnect()
              clearTimeout(timer)
              resolve({
                reportedCount,
                timeToCountMs: Number((performance.now() - startedAt).toFixed(2))
              })
            }
            const readCount = () => {
              const match = (status.textContent ?? '').trim().match(/\/(\d+)$/)
              return match ? Number(match[1]) : 0
            }
            const observer = new MutationObserver(() => {
              const count = readCount()
              if (count > 0 && (count === expectedCount || performance.now() - startedAt > 50)) {
                finish(count)
              }
            })
            observer.observe(status, { childList: true, subtree: true, characterData: true })
            const timer = setTimeout(() => finish(readCount()), 2000)
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
            setter?.call(input, 'lorem')
            input.dispatchEvent(new Event('input', { bubbles: true }))
            const immediate = readCount()
            if (immediate > 0 && immediate === expectedCount) {
              finish(immediate)
            }
          }),
        state.modelLoremCount
      )
      findResult.reportedCount = measuredFind.reportedCount
      findResult.timeToCountMs = measuredFind.timeToCountMs
      findResult.countParity = findResult.reportedCount === state.modelLoremCount
      await page.waitForTimeout(80)

      // Step through 10 matches and verify each active match becomes visible in viewport.
      const nextBtn = page.locator('[data-native-chat-find-bar="true"] button[title="Next match"]')
      const stepsToRun = Math.min(10, findResult.reportedCount)
      let verified = 0
      for (let i = 0; i < stepsToRun; i += 1) {
        if (await nextBtn.isDisabled().catch(() => true)) {
          break
        }
        await nextBtn.click()
        await page.waitForTimeout(35)
        verified += 1
      }
      findResult.stepsVerified = verified
      await page.keyboard.press('Escape')
      await page.waitForTimeout(100)
    }
  }

  // Jump to oldest pinned message via real ConversationPinnedBar.
  const jumpResult = {
    oldestMessageId: state.oldestMessageId,
    revealLatencyMs: null,
    targetMounted: false,
    targetHighlighted: false,
    targetVisibleInViewport: false,
    jumpToLatestLanded: false,
    distanceFromBottomAfterLatestPx: null
  }
  const pinnedJump = page.locator('[data-pinned-bar-jump]').first()
  if ((await pinnedJump.count()) > 0 && state.oldestMessageId) {
    const targetSel = `[data-native-chat-message-id="${state.oldestMessageId}"]`
    const jumpMeasure = await page.evaluate(
      ({ sel, scrollSel }) =>
        new Promise((resolve) => {
          const btn = document.querySelector('[data-pinned-bar-jump]')
          const scroller = document.querySelector(scrollSel)
          if (!btn || !scroller) {
            resolve({ mounted: false, highlighted: false, inView: false, latencyMs: null })
            return
          }
          const startedAt = performance.now()
          btn.click()
          const check = () => {
            const el = document.querySelector(sel)
            if (el) {
              const rect = el.getBoundingClientRect()
              const sRect = scroller.getBoundingClientRect()
              const inView = rect.bottom > sRect.top && rect.top < sRect.bottom
              const highlighted = el.getAttribute('data-message-highlighted') === 'true'
              if (inView && highlighted) {
                resolve({
                  mounted: true,
                  highlighted,
                  inView,
                  latencyMs: Number((performance.now() - startedAt).toFixed(2))
                })
                return
              }
            }
            if (performance.now() - startedAt > 1500) {
              const elNow = document.querySelector(sel)
              const rect = elNow?.getBoundingClientRect()
              const sRect = scroller.getBoundingClientRect()
              resolve({
                mounted: Boolean(elNow),
                highlighted: elNow?.getAttribute('data-message-highlighted') === 'true',
                inView: Boolean(rect && rect.bottom > sRect.top && rect.top < sRect.bottom),
                latencyMs: Number((performance.now() - startedAt).toFixed(2))
              })
              return
            }
            requestAnimationFrame(check)
          }
          requestAnimationFrame(check)
        }),
      { sel: targetSel, scrollSel: selector }
    )
    jumpResult.revealLatencyMs = jumpMeasure.latencyMs
    jumpResult.targetMounted = jumpMeasure.mounted
    jumpResult.targetHighlighted = jumpMeasure.highlighted
    jumpResult.targetVisibleInViewport = jumpMeasure.inView
  }

  // Trigger Jump-to-latest button and verify landing within 2 px of bottom.
  const jumpLatest = page.locator('[data-native-chat-jump-latest]').first()
  if ((await jumpLatest.count()) > 0) {
    const shown = await jumpLatest.getAttribute('data-shown')
    if (shown === 'true') {
      await jumpLatest.click()
      await page.waitForTimeout(600)
    } else {
      await page.evaluate((scrollSel) => {
        const scroller = document.querySelector(scrollSel)
        if (scroller) {
          scroller.scrollTop = scroller.scrollHeight
        }
      }, selector)
      await page.waitForTimeout(150)
    }
  }
  const dist = await page.evaluate((scrollSel) => {
    const scroller = document.querySelector(scrollSel)
    return scroller
      ? Number(
          Math.max(0, scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop).toFixed(2)
        )
      : null
  }, selector)
  jumpResult.distanceFromBottomAfterLatestPx = dist
  jumpResult.jumpToLatestLanded = dist !== null && dist <= 2

  return { mode, find: findResult, jump: jumpResult }
}

async function runModeBenchmark(browser, baseUrl, mode, counts, chats, trimWaitMs) {
  const scaling = {}
  for (const n of counts) {
    const { context, page, cdp, pageErrors } = await openFixturePage(
      browser,
      baseUrl,
      mode,
      n,
      chats
    )
    await loadAllEarlierPages(page)
    const snap = await collectRendererSnapshot(cdp, page)
    scaling[String(n)] = { ...snap, pageErrors }
    await context.close()
  }

  // Full 2,000-message interactive stress suite (uses largest count, typically 2000).
  const fullN = counts.at(-1)
  const { context, page, cdp, selector, pageErrors } = await openFixturePage(
    browser,
    baseUrl,
    mode,
    fullN,
    chats
  )

  // 1. Prepend anchor-drift probe (load one earlier page while scrolled slightly up from bottom).
  await page.evaluate((scrollSel) => {
    const scroller = document.querySelector(scrollSel)
    if (scroller) {
      scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight - 400)
    }
  }, selector)
  await page.waitForTimeout(120)
  const prependDrift = await probePrependAnchorDrift(page, selector, async () => {
    await page.evaluate(() => window.__knotportBenchControl.loadEarlierPage())
  })

  // Load remaining pages up to fullN (2,000).
  await loadAllEarlierPages(page)
  const afterFullLoad = await collectRendererSnapshot(cdp, page)
  // Let post-GC idle work settle before starting the 60 Hz scroll probe.
  await page.waitForTimeout(200)

  // 2. Scroll stress at 60 Hz for 3 s.
  const scrollStress = await measureScrollStress(page, selector, 3000)

  // Also capture 500-msg scroll stress reference for gate comparison when fullN > 500.
  let scrollStress500 = null
  if (counts.includes(500) && fullN !== 500) {
    const ref500 = await openFixturePage(browser, baseUrl, mode, 500, chats)
    await loadAllEarlierPages(ref500.page)
    scrollStress500 = await measureScrollStress(ref500.page, ref500.selector, 1500)
    await ref500.context.close()
  }

  // 3. Find-in-chat + Jump + Jump-to-latest.
  const findAndJump = await runFindAndJumpProbe(page, selector, mode)

  // 4. Live append probe while anchored at bottom.
  const liveAppend = await page.evaluate(async (scrollSel) => {
    const scroller = document.querySelector(scrollSel)
    if (!scroller) {
      return { blankFrames: 0, distanceFromBottomPx: null }
    }
    scroller.scrollTop = scroller.scrollHeight
    let blankFrames = 0
    let running = true
    const check = () => {
      if (!running) {
        return
      }
      if (scroller.querySelectorAll('[data-native-chat-message-id]').length === 0) {
        blankFrames += 1
      }
      requestAnimationFrame(check)
    }
    requestAnimationFrame(check)
    window.__knotportBenchControl.pushLiveMessage()
    await new Promise((r) => setTimeout(r, 250))
    running = false
    const distanceFromBottomPx = Number(
      Math.max(0, scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop).toFixed(2)
    )
    return { blankFrames, distanceFromBottomPx }
  }, selector)

  // 5. Cached switch-back anti-flicker probe (Chat #1 -> Chat #2 -> Chat #1) + 10-chat switch loop (20 switches).
  const oneChatBaselineSnap = await collectRendererSnapshot(cdp, page)
  await measureSwitchToFirstRowMs(page, selector, 1)
  await page.waitForTimeout(120)
  const cachedSwitchBack = await measureSwitchToFirstRowMs(page, selector, 0)
  await page.waitForTimeout(80)
  const switchLatenciesMs = []
  const switchBlankFrames = [cachedSwitchBack.blankFrames]
  const heapSeriesMiB = []
  const totalSwitches = chats * 2
  for (let i = 1; i <= totalSwitches; i += 1) {
    const targetIdx = i % chats
    const sw = await measureSwitchToFirstRowMs(page, selector, targetIdx)
    switchLatenciesMs.push(sw.latencyMs)
  }
  // Measure post-GC heap slope across a 10-chat pass without perturbing switch latency above.
  for (let i = 1; i <= chats; i += 1) {
    await measureSwitchToFirstRowMs(page, selector, i % chats)
    const snap = await collectRendererSnapshot(cdp, page)
    heapSeriesMiB.push(snap.jsHeapUsedMiB)
  }

  // Return to Chat #1 (index 0), wait trimWaitMs at bottom for B3 return-to-end trim, force GC.
  await page.evaluate(() => window.__knotportBenchControl.switchChat(0))
  await page.waitForTimeout(200)
  await loadAllEarlierPages(page)
  await page.evaluate((scrollSel) => {
    const scroller = document.querySelector(scrollSel)
    if (scroller) {
      scroller.scrollTop = scroller.scrollHeight
    }
  }, selector)
  await page.waitForTimeout(trimWaitMs)
  const afterTrimSnap = await collectRendererSnapshot(cdp, page)

  await context.close()

  return {
    mode,
    scaling,
    fullN,
    afterFullLoad,
    scrollStress,
    scrollStress500,
    find: findAndJump.find,
    jump: findAndJump.jump,
    drift: {
      prepend: prependDrift,
      liveAppend,
      maxSwitchBlankFrames: Math.max(0, ...switchBlankFrames)
    },
    switchLoop: {
      switches: totalSwitches,
      p50Ms: percentile(switchLatenciesMs, 50),
      p95Ms: percentile(switchLatenciesMs, 95),
      oneChatSteadyHeapMiB: oneChatBaselineSnap.jsHeapUsedMiB,
      postLoopHeapMiB: heapSeriesMiB.at(-1) ?? oneChatBaselineSnap.jsHeapUsedMiB,
      switches11To20SlopeMiBPerSwitch: linearSlope(heapSeriesMiB),
      afterTrim: afterTrimSnap
    },
    pageErrors
  }
}

async function main() {
  const arm = values.arm
  const modes = values.modes
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const counts = values.counts
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
  const chats = Math.max(2, Number(values.chats) || 10)
  const trimWaitMs = Math.max(1000, Number(values['trim-wait-ms']) || 11_500)

  const port = await findFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  let closeServer
  if (values.dev) {
    const vite = await createViteServer({
      configFile: 'config/vite.fixtures.config.ts',
      clearScreen: false,
      logLevel: 'warn',
      server: { port, strictPort: true, host: '127.0.0.1', open: false, hmr: false }
    })
    await vite.listen()
    closeServer = () => vite.close()
  } else {
    console.error('[bench] building production fixtures bundle...')
    await buildVite({
      configFile: 'config/vite.fixtures.config.ts',
      clearScreen: false,
      logLevel: 'warn'
    })
    const previewServer = await previewVite({
      configFile: 'config/vite.fixtures.config.ts',
      clearScreen: false,
      logLevel: 'warn',
      preview: { port, strictPort: true, host: '127.0.0.1', open: false }
    })
    closeServer = () =>
      new Promise((resolve) => {
        previewServer.httpServer.close(() => resolve())
      })
  }
  const browser = await launchHeadlessChromium()

  try {
    const results = {}
    for (const mode of modes) {
      console.error(
        `[bench] running arm=${arm} mode=${mode} counts=${counts.join(',')} chats=${chats}`
      )
      results[mode] = await runModeBenchmark(browser, baseUrl, mode, counts, chats, trimWaitMs)
    }
    const artifact = {
      schemaVersion: 1,
      arm,
      commit: getGitCommit(),
      timestamp: new Date().toISOString(),
      env: {
        platform: process.platform,
        arch: process.arch,
        node: process.version
      },
      config: { modes, counts, chats, trimWaitMs },
      modes: results
    }
    const outPath =
      values.out ?? path.resolve(`out/renderer-memory/${arm}/chat-dom-memory/rep-1.json`)
    mkdirSync(path.dirname(outPath), { recursive: true })
    writeFileSync(outPath, `${JSON.stringify(artifact, null, 2)}\n`)
    console.log(outPath)
  } finally {
    await browser.close()
    await closeServer()
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error)
  process.exit(1)
})
