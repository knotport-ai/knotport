#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { startFixturePagesServer } from './fixture-pages-server.mjs'
import { collectAppMemorySnapshot } from './process-footprint.mjs'
import { evaluateTrackAGates, renderMarkdownReport } from './browser-tabs-bench-gates.mjs'
import {
  buildAppIfNeeded,
  launchBenchApp,
  runCmd,
  sleep,
  waitForGuestLoadedByOrigin
} from './browser-tabs-bench-launcher.mjs'

function parseArgs(argv) {
  const opts = {
    reps: 4,
    tabs: 10,
    budgetCap: 3,
    skipBuild: false,
    outputDir: 'out/renderer-memory/browser-tabs'
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => {
      const val = argv[i + 1]
      if (!val || val.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`)
      }
      i += 1
      return val
    }
    if (arg === '--reps') {
      opts.reps = Math.max(2, Math.floor(Number(next())))
    } else if (arg === '--tabs') {
      opts.tabs = Math.max(5, Math.floor(Number(next())))
    } else if (arg === '--budget-cap') {
      opts.budgetCap = Math.max(1, Math.floor(Number(next())))
    } else if (arg === '--skip-build') {
      opts.skipBuild = true
    } else if (arg === '--output-dir') {
      opts.outputDir = next()
    }
  }
  return opts
}

function buildTabSpecs(server, worktreeIds, tabCount) {
  const wt = (i) => worktreeIds[i % worktreeIds.length]
  const tabSpecs = []
  const unprotectedCount = tabCount - 3
  tabSpecs.push({
    kind: 'scroll',
    protected: false,
    worktreeId: wt(0),
    origin: server.originFor(1),
    url: `${server.originFor(1)}/scroll-start?seed=1`,
    secondUrl: `${server.originFor(1)}/scroll?seed=1&y=7345`,
    title: 'Scroll Fixture'
  })
  for (let i = 2; i <= unprotectedCount; i += 1) {
    tabSpecs.push({
      kind: 'heavy',
      protected: false,
      worktreeId: wt(i - 1),
      origin: server.originFor(i),
      url: `${server.originFor(i)}/heavy?seed=${i}&label=Heavy+${i}`,
      title: `Heavy ${i}`
    })
  }
  const baseIdx = unprotectedCount + 1
  tabSpecs.push(
    {
      kind: 'pinned',
      protected: true,
      worktreeId: wt(0),
      origin: server.originFor(baseIdx),
      url: `${server.originFor(baseIdx)}/heavy?seed=${baseIdx}&label=Pinned+Tab`,
      title: 'Pinned Tab'
    },
    {
      kind: 'audio',
      protected: true,
      worktreeId: wt(1),
      origin: server.originFor(baseIdx + 1),
      url: `${server.originFor(baseIdx + 1)}/audio?seed=${baseIdx + 1}`,
      title: 'Audio Tab'
    },
    {
      kind: 'form',
      protected: true,
      worktreeId: wt(2),
      origin: server.originFor(baseIdx + 2),
      url: `${server.originFor(baseIdx + 2)}/form?seed=${baseIdx + 2}`,
      title: 'Form Draft Tab'
    }
  )
  return tabSpecs
}

async function measureScrollWake({ app, page, firstWt, scrollSpec }) {
  await page.evaluate((wtId) => {
    const store = window.__store
    store.getState().setActiveWorktree(wtId)
  }, firstWt)
  await sleep(200)

  const wakeTiming = await page.evaluate(
    ({ scrollTabId, scrollPageId, wtId }) =>
      new Promise((resolve) => {
        const startedAt = performance.now()
        let placeholderVisibleMs = null
        const checkPlaceholder = () => {
          const el = document.querySelector(`[data-browser-wake-placeholder="${scrollPageId}"]`)
          if (el && placeholderVisibleMs === null) {
            placeholderVisibleMs = performance.now() - startedAt
          }
        }
        const observer = new MutationObserver(() => {
          checkPlaceholder()
          if (placeholderVisibleMs !== null) {
            observer.disconnect()
          }
        })
        observer.observe(document.body, { childList: true, subtree: true, attributes: true })
        window.__store.getState().activateTab(scrollTabId, { worktreeId: wtId })
        requestAnimationFrame(() => {
          checkPlaceholder()
          setTimeout(() => {
            observer.disconnect()
            resolve({ placeholderVisibleMs })
          }, 120)
        })
      }),
    { scrollTabId: scrollSpec.unifiedTabId, scrollPageId: scrollSpec.pageId, wtId: firstWt }
  )

  const loadStart = Date.now()
  const wokenGuest = await waitForGuestLoadedByOrigin(app, scrollSpec.origin, 15_000)
  const loadCommitMs = Date.now() - loadStart
  await sleep(500)
  const restored = await app.evaluate(async ({ webContents }, guestId) => {
    const wc = webContents.fromId(guestId)
    return wc.executeJavaScript(
      '({ scrollTop: window.scrollY, historyLength: window.history.length })'
    )
  }, wokenGuest.id)

  return {
    placeholderVisibleMs: wakeTiming.placeholderVisibleMs,
    loadCommitMs,
    scrollTop: Math.round(restored.scrollTop),
    historyLength: restored.historyLength
  }
}

async function runMainArm({ mainPath, server, rootDir, arm, tabCount, budgetCap }) {
  const isBaselineLike = arm === 'baseline' || arm === 'A-idle-parity'
  const isPressure = arm === 'A-pressure'
  const maxHiddenLive = isBaselineLike || isPressure ? 0 : budgetCap
  const extraEnv = {
    KNOTPORT_E2E_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE: String(maxHiddenLive),
    KNOTPORT_E2E_BROWSER_MEMORY_SAVER_IDLE_MS: isBaselineLike ? '14400000' : '600000',
    KNOTPORT_E2E_BROWSER_MEMORY_SAVER_BUDGET_GRACE_MS: '6000',
    KNOTPORT_E2E_BROWSER_MEMORY_SAVER_PRESSURE_IDLE_MS: '6000',
    KNOTPORT_E2E_SYSTEM_MEMORY_LEVEL: isPressure ? 'moderate' : 'none',
    KNOTPORT_E2E_HOST_MEMORY_SAMPLE_INTERVAL_MS: '1000'
  }

  const session = await launchBenchApp(mainPath, extraEnv, maxHiddenLive)
  try {
    const { app, page, worktreeIds } = session
    const tabSpecs = buildTabSpecs(server, worktreeIds, tabCount)
    const opened = []
    for (const spec of tabSpecs) {
      const created = await page.evaluate(
        ({ worktreeId, url, title, pin }) => {
          const store = window.__store
          store.getState().setActiveWorktree(worktreeId)
          const ws = store.getState().createBrowserTab(worktreeId, url, { title })
          const pages = store.getState().browserPagesByWorkspace[ws.id] ?? []
          const pageId = pages[0]?.id ?? ws.activePageId
          const unified = (store.getState().unifiedTabsByWorktree[worktreeId] ?? []).find(
            (t) => t.contentType === 'browser' && t.entityId === ws.id
          )
          if (pin && unified) {
            store.getState().pinTab(unified.id, { recordInteraction: false })
          }
          return { workspaceId: ws.id, pageId, unifiedTabId: unified?.id ?? null }
        },
        {
          worktreeId: spec.worktreeId,
          url: spec.url,
          title: spec.title,
          pin: spec.kind === 'pinned'
        }
      )
      const guest = await waitForGuestLoadedByOrigin(app, spec.origin)
      if (spec.kind === 'scroll') {
        await app.evaluate(
          async ({ webContents }, { guestId, secondUrl }) => {
            const wc = webContents.fromId(guestId)
            await wc.loadURL(secondUrl)
            await wc.executeJavaScript('window.scrollTo(0, 7345); window.scrollY;')
          },
          { guestId: guest.id, secondUrl: spec.secondUrl }
        )
        await sleep(300)
      } else if (spec.kind === 'audio' || spec.kind === 'form') {
        await sleep(800)
      }
      opened.push({ ...spec, ...created })
      await sleep(250)
    }

    // Switch to a terminal tab on wt0 so all 10 browser tabs (7 heavy + pinned + audio + form) are hidden.
    await page.evaluate((firstWt) => {
      const store = window.__store
      store.getState().setActiveWorktree(firstWt)
      store.getState().createTab(firstWt)
    }, worktreeIds[0])

    await sleep(1500)
    const t0 = await collectAppMemorySnapshot(app, rootDir)

    await sleep(isPressure ? 22_000 : 16_000)
    const t1 = await collectAppMemorySnapshot(app, rootDir)

    const liveOrigins = new Set(t1.guests.map((g) => new URL(g.url).origin))
    const protectedSpecs = opened.filter((s) => s.protected)
    const unprotectedSpecs = opened.filter((s) => !s.protected)
    const protectedLiveCount = protectedSpecs.filter((s) => liveOrigins.has(s.origin)).length
    const t1UnprotectedLiveGuests = unprotectedSpecs.filter((s) => liveOrigins.has(s.origin)).length

    let t2Wake = null
    const scrollSpec = opened.find((s) => s.kind === 'scroll')
    if (!isBaselineLike && scrollSpec && !liveOrigins.has(scrollSpec.origin)) {
      t2Wake = await measureScrollWake({
        app,
        page,
        firstWt: worktreeIds[0],
        scrollSpec
      })
    }

    return {
      arm,
      tabCount,
      protectedCount: protectedSpecs.length,
      protectedLiveCount,
      protectedLostCount: protectedSpecs.length - protectedLiveCount,
      t1UnprotectedLiveGuests,
      t0,
      t1,
      t2Wake
    }
  } finally {
    await session.dispose()
  }
}

async function runRevisitUrgentAndControlsCheck({ mainPath, server }) {
  const session = await launchBenchApp(
    mainPath,
    {
      KNOTPORT_E2E_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE: '0',
      KNOTPORT_E2E_BROWSER_MEMORY_SAVER_URGENT_HIDDEN_MS: '3000',
      KNOTPORT_E2E_BROWSER_MEMORY_SAVER_IDLE_MS: '600000',
      KNOTPORT_E2E_SYSTEM_MEMORY_LEVEL: 'critical',
      KNOTPORT_E2E_HOST_MEMORY_SAMPLE_INTERVAL_MS: '1000'
    },
    0
  )
  try {
    const { app, page, worktreeIds } = session
    const wt0 = worktreeIds[0]
    const frequentOrigin = server.originFor(50)
    const postOrigin = server.originFor(51)
    const iframeOrigin = server.originFor(52)

    const tabs = await page.evaluate(
      ({ worktreeId, urls }) => {
        const store = window.__store
        store.getState().setActiveWorktree(worktreeId)
        return urls.map(({ kind, url }) => {
          const ws = store.getState().createBrowserTab(worktreeId, url, { title: kind })
          const unified = (store.getState().unifiedTabsByWorktree[worktreeId] ?? []).find(
            (t) => t.contentType === 'browser' && t.entityId === ws.id
          )
          return { kind, workspaceId: ws.id, unifiedTabId: unified?.id ?? null }
        })
      },
      {
        worktreeId: wt0,
        urls: [
          { kind: 'frequent', url: `${frequentOrigin}/heavy?seed=50` },
          { kind: 'post', url: `${postOrigin}/post?seed=51` },
          { kind: 'iframe', url: `${iframeOrigin}/iframe?seed=52` }
        ]
      }
    )

    for (const origin of [frequentOrigin, postOrigin, iframeOrigin]) {
      await waitForGuestLoadedByOrigin(app, origin)
    }
    await sleep(600)

    const freqTab = tabs.find((t) => t.kind === 'frequent')
    const otherTab = tabs.find((t) => t.kind === 'post')
    for (let i = 0; i < 20; i += 1) {
      await page.evaluate(
        ({ worktreeId, a, b }) => {
          const store = window.__store
          store.getState().activateTab(b, { worktreeId })
          store.getState().activateTab(a, { worktreeId })
        },
        { worktreeId: wt0, a: freqTab.unifiedTabId, b: otherTab.unifiedTabId }
      )
      await sleep(40)
    }
    // Leave the protected POST tab active so the 20x-revisited tab reports visible=false.
    await page.evaluate(
      ({ worktreeId, other }) => {
        window.__store.getState().activateTab(other, { worktreeId })
      },
      { worktreeId: wt0, other: otherTab.unifiedTabId }
    )
    await sleep(9000)

    const liveOrigins = await app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .filter((w) => !w.isDestroyed() && w.getType() === 'webview')
        .map((w) => {
          try {
            return new URL(w.getURL()).origin
          } catch {
            return ''
          }
        })
    )
    const liveSet = new Set(liveOrigins)
    return {
      revisitUrgentDiscarded: !liveSet.has(frequentOrigin),
      postProtectedLive: liveSet.has(postOrigin),
      iframeProtectedLive: liveSet.has(iframeOrigin)
    }
  } finally {
    await session.dispose()
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const rootDir = path.resolve(import.meta.dirname, '../../../..')
  const mainPath = buildAppIfNeeded(rootDir, opts.skipBuild)
  const commit = runCmd('git', ['rev-parse', '--short', 'HEAD'], { cwd: rootDir }).trim()
  mkdirSync(opts.outputDir, { recursive: true })

  const server = await startFixturePagesServer()
  const baselineRuns = []
  const budgetRuns = []
  const pressureRuns = []
  const parityRuns = []
  const revisitUrgentRuns = []

  try {
    const abbaOrder = []
    for (let i = 0; i < opts.reps; i += 1) {
      if (i % 2 === 0) {
        abbaOrder.push('baseline', 'A-budget')
      } else {
        abbaOrder.push('A-budget', 'baseline')
      }
    }
    for (const arm of abbaOrder) {
      console.log(`[track-a-bench] running arm=${arm} (${opts.tabs} tabs, cap=${opts.budgetCap})`)
      const result = await runMainArm({
        mainPath,
        server,
        rootDir,
        arm,
        tabCount: opts.tabs,
        budgetCap: opts.budgetCap
      })
      if (arm === 'baseline') {
        baselineRuns.push(result)
      } else {
        budgetRuns.push(result)
      }
    }

    for (let i = 0; i < 2; i += 1) {
      console.log(`[track-a-bench] running arm=A-pressure (rep ${i + 1}/2)`)
      pressureRuns.push(
        await runMainArm({
          mainPath,
          server,
          rootDir,
          arm: 'A-pressure',
          tabCount: opts.tabs,
          budgetCap: opts.budgetCap
        })
      )
    }

    for (let i = 0; i < 2; i += 1) {
      console.log(`[track-a-bench] running arm=A-idle-parity (rep ${i + 1}/2)`)
      parityRuns.push(
        await runMainArm({
          mainPath,
          server,
          rootDir,
          arm: 'A-idle-parity',
          tabCount: opts.tabs,
          budgetCap: opts.budgetCap
        })
      )
    }

    console.log('[track-a-bench] running revisit>15 urgent + post/iframe control check')
    const revisitCheck = await runRevisitUrgentAndControlsCheck({ mainPath, server })
    revisitUrgentRuns.push(revisitCheck)
    if (!revisitCheck.postProtectedLive || !revisitCheck.iframeProtectedLive) {
      budgetRuns[0].protectedLostCount +=
        (revisitCheck.postProtectedLive ? 0 : 1) + (revisitCheck.iframeProtectedLive ? 0 : 1)
    }

    const evaluation = evaluateTrackAGates({
      baselineRuns,
      budgetRuns,
      pressureRuns,
      parityRuns,
      revisitUrgentRuns,
      tabCount: opts.tabs,
      budgetCap: opts.budgetCap
    })
    const report = {
      commit,
      generatedAt: new Date().toISOString(),
      footprintSource: baselineRuns[0]?.t1.footprintSource ?? 'unknown',
      config: { reps: opts.reps, tabs: opts.tabs, budgetCap: opts.budgetCap },
      evaluation,
      arms: {
        baseline: baselineRuns,
        budget: budgetRuns,
        pressure: pressureRuns,
        parity: parityRuns,
        revisitUrgent: revisitUrgentRuns
      }
    }

    writeFileSync(
      path.join(opts.outputDir, 'baseline.json'),
      `${JSON.stringify({ commit, runs: baselineRuns }, null, 2)}\n`
    )
    writeFileSync(path.join(opts.outputDir, 'after.json'), `${JSON.stringify(report, null, 2)}\n`)
    const md = renderMarkdownReport(report)
    writeFileSync(path.join(opts.outputDir, 'README.md'), `${md}\n`)
    console.log(`\n${md}`)

    if (!evaluation.passed) {
      console.error(`[track-a-bench] FAILED ${evaluation.hardFailures.length} hard gate(s).`)
      process.exitCode = 1
    }
  } finally {
    await server.close()
  }
  process.exit(process.exitCode ?? 0)
}

await main()
