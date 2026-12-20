// CDP renderer memory, DOM counters, 60 Hz scroll smoothness, and rAF anchor-drift probes.

function percentile(sorted, p) {
  if (sorted.length === 0) {
    return 0
  }
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Number(sorted[index].toFixed(2))
}

function metricMap(metrics) {
  const out = {}
  for (const entry of metrics ?? []) {
    out[entry.name] = entry.value
  }
  return out
}

export async function createCdpMetricsSession(page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  await cdp.send('HeapProfiler.enable')
  return cdp
}

export async function collectRendererSnapshot(cdp, page) {
  await cdp.send('HeapProfiler.collectGarbage')
  await page.waitForTimeout(40)
  await cdp.send('HeapProfiler.collectGarbage')
  const domCounters = await cdp.send('Memory.getDOMCounters')
  const perf = await cdp.send('Performance.getMetrics')
  const perfByName = metricMap(perf.metrics)
  const domDetails = await page.evaluate(() => {
    const transcriptNodes = document.querySelectorAll(
      '[data-native-chat-scroll] *, [data-group-chat-scroll] *, [data-conversation-transcript-scroll] *'
    ).length
    const mountedMessages = document.querySelectorAll('[data-contact-message]').length
    const scroller = document.querySelector(
      '[data-native-chat-scroll], [data-group-chat-scroll], [data-conversation-transcript-scroll]'
    )
    const distanceFromBottom = scroller
      ? Math.max(0, scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop)
      : null
    return {
      transcriptDomNodes: transcriptNodes,
      mountedMessages,
      distanceFromBottom: distanceFromBottom == null ? null : Number(distanceFromBottom.toFixed(2))
    }
  })
  return {
    documents: domCounters.documents,
    nodes: domCounters.nodes,
    jsEventListeners: domCounters.jsEventListeners,
    jsHeapUsedBytes: Math.round(perfByName.JSHeapUsedSize ?? 0),
    jsHeapTotalBytes: Math.round(perfByName.JSHeapTotalSize ?? 0),
    jsHeapUsedMiB: Number(((perfByName.JSHeapUsedSize ?? 0) / (1024 * 1024)).toFixed(2)),
    layoutCount: perfByName.LayoutCount ?? 0,
    recalcStyleCount: perfByName.RecalcStyleCount ?? 0,
    layoutDurationSec: Number((perfByName.LayoutDuration ?? 0).toFixed(4)),
    recalcStyleDurationSec: Number((perfByName.RecalcStyleDuration ?? 0).toFixed(4)),
    ...domDetails
  }
}

export async function measureScrollStress(page, scrollerSelector, durationMs = 3000) {
  const box = await page.locator(scrollerSelector).first().boundingBox()
  if (!box) {
    throw new Error(`Scroll container not found for selector: ${scrollerSelector}`)
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.evaluate(() => {
    const state = {
      running: true,
      deltas: [],
      lastTs: 0,
      loafs: []
    }
    let observer = null
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            state.loafs.push(entry.duration)
          }
        })
        observer.observe({ type: 'long-animation-frame', buffered: false })
      } catch {
        observer = null
      }
    }
    const tick = (ts) => {
      if (state.lastTs > 0) {
        state.deltas.push(ts - state.lastTs)
      }
      state.lastTs = ts
      if (state.running) {
        requestAnimationFrame(tick)
      }
    }
    requestAnimationFrame(tick)
    window.__knotportScrollProbe = {
      stop: () => {
        state.running = false
        observer?.disconnect()
        return { deltas: state.deltas, loafs: state.loafs }
      }
    }
  })

  const startedAt = performance.now()
  const intervalMs = 1000 / 60
  let step = 0
  while (performance.now() - startedAt < durationMs) {
    const direction = step % 120 < 90 ? -120 : 120
    await page.mouse.wheel(0, direction)
    step += 1
    const nextDue = startedAt + step * intervalMs
    const waitMs = nextDue - performance.now()
    if (waitMs > 1) {
      await page.waitForTimeout(Math.floor(waitMs))
    }
  }

  const raw = await page.evaluate(() => {
    const probe = window.__knotportScrollProbe
    delete window.__knotportScrollProbe
    return probe ? probe.stop() : { deltas: [], loafs: [] }
  })
  const sorted = [...raw.deltas].sort((a, b) => a - b)
  const dropped = sorted.filter((delta) => delta > 33.3).length
  const loafSorted = [...raw.loafs].sort((a, b) => a - b)
  return {
    frames: sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length > 0 ? Number((sorted.at(-1) ?? 0).toFixed(2)) : 0,
    droppedOver33msPct:
      sorted.length > 0 ? Number(((dropped / sorted.length) * 100).toFixed(2)) : 0,
    loafCount: loafSorted.length,
    loafMaxMs: loafSorted.length > 0 ? Number((loafSorted.at(-1) ?? 0).toFixed(2)) : 0
  }
}

export async function probePrependAnchorDrift(page, scrollerSelector, triggerPrepend) {
  const anchor = await page.evaluate((selector) => {
    const scroller = document.querySelector(selector)
    if (!scroller) {
      return null
    }
    const scrollerRect = scroller.getBoundingClientRect()
    const rows = Array.from(scroller.querySelectorAll('[data-native-chat-message-id]'))
    for (const row of rows) {
      const rect = row.getBoundingClientRect()
      if (rect.top >= scrollerRect.top + 8 && rect.bottom <= scrollerRect.bottom - 8) {
        const id = row.getAttribute('data-native-chat-message-id')
        if (id) {
          window.__knotportDriftProbe = {
            id,
            initialTop: rect.top,
            maxDriftPx: 0,
            blankFrames: 0,
            frames: 0,
            running: true
          }
          const track = () => {
            const state = window.__knotportDriftProbe
            if (!state || !state.running) {
              return
            }
            const mounted = scroller.querySelectorAll('[data-native-chat-message-id]').length
            if (mounted === 0) {
              state.blankFrames += 1
            }
            const el = scroller.querySelector(
              `[data-native-chat-message-id="${CSS.escape(state.id)}"]`
            )
            if (el) {
              const drift = Math.abs(el.getBoundingClientRect().top - state.initialTop)
              if (drift > state.maxDriftPx) {
                state.maxDriftPx = drift
              }
            }
            state.frames += 1
            requestAnimationFrame(track)
          }
          requestAnimationFrame(track)
          return { id, initialTop: rect.top }
        }
      }
    }
    return null
  }, scrollerSelector)

  if (!anchor) {
    return { anchorId: null, maxDriftPx: 0, blankFrames: 0, frames: 0 }
  }

  await triggerPrepend()
  await page.waitForTimeout(350)

  return page.evaluate(() => {
    const state = window.__knotportDriftProbe
    delete window.__knotportDriftProbe
    if (!state) {
      return { anchorId: null, maxDriftPx: 0, blankFrames: 0, frames: 0 }
    }
    state.running = false
    return {
      anchorId: state.id,
      maxDriftPx: Number(state.maxDriftPx.toFixed(2)),
      blankFrames: state.blankFrames,
      frames: state.frames
    }
  })
}

export async function measureSwitchToFirstRowMs(page, scrollerSelector, targetIndex) {
  return page.evaluate(
    ({ selector, idx }) =>
      new Promise((resolve) => {
        const prevFirst =
          document
            .querySelector(`${selector} [data-native-chat-message-id]`)
            ?.getAttribute('data-native-chat-message-id') ?? null
        const start = performance.now()
        window.__knotportBenchControl.switchChat(idx)
        let blankFrames = 0
        const check = () => {
          const rows = document.querySelectorAll(`${selector} [data-native-chat-message-id]`)
          if (rows.length === 0) {
            blankFrames += 1
            if (performance.now() - start > 5000) {
              resolve({ latencyMs: 5000, blankFrames })
              return
            }
            requestAnimationFrame(check)
            return
          }
          const currFirst = rows[0]?.getAttribute('data-native-chat-message-id') ?? null
          if (currFirst === prevFirst && performance.now() - start < 250) {
            requestAnimationFrame(check)
            return
          }
          resolve({
            latencyMs: Number((performance.now() - start).toFixed(2)),
            blankFrames
          })
        }
        requestAnimationFrame(check)
      }),
    { selector: scrollerSelector, idx: targetIndex }
  )
}
