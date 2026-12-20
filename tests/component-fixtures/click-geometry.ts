import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'

export async function openDesktop(page: Page, id: string, theme: 'light' | 'dark' = 'light') {
  await page.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => route.abort()
  )
  await page.goto(`/fixtures.html?id=${id}&theme=${theme}`)
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 60000
  })
  await page.evaluate(() => document.fonts.ready)
}

// Include input-related shifts in the geometry assertions even when Chromium excludes them from CLS.
export async function measure(
  info: TestInfo,
  name: string,
  target: Locator,
  anchors: Record<string, string>,
  action = () => target.click()
) {
  const page = target.page()
  await target.scrollIntoViewIfNeeded()
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )
  const recorder = await page.evaluateHandle((selectors) => {
    let start = performance.now()
    const timers: number[] = []
    const onPointerDown = () => {
      start = performance.now()
      // Exclude Playwright scrolling to reveal a covered control. Capture before React handles the press.
      frames.splice(0, frames.length, { ms: 0, requested: 0, boxes: read() })
      shifts.length = 0
      for (const delay of [16, 50, 150, 300]) {
        timers.push(window.setTimeout(() => sample(delay), delay))
      }
    }
    const read = () =>
      Object.fromEntries(
        Object.entries(selectors).map(([key, selector]) => {
          const element = document.querySelector(selector)
          if (!element?.getClientRects().length) {
            throw new Error(`Missing layout anchor ${key}`)
          }
          const { x, y, height } = element.getBoundingClientRect()
          return [key, { x, y, height, scrollTop: element.scrollTop }]
        })
      )
    const frames = [{ ms: 0, requested: 0, boxes: read() }]
    window.addEventListener('pointerdown', onPointerDown, { capture: true, once: true })
    const shifts: { value: number; time: number }[] = []
    const record = (entries: PerformanceEntry[]) => {
      for (const entry of entries) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean }
        if (!shift.hadRecentInput && shift.startTime >= start) {
          shifts.push({ value: shift.value, time: shift.startTime })
        }
      }
    }
    const observer = new PerformanceObserver((list) => record(list.getEntries()))
    observer.observe({ type: 'layout-shift' })
    let error = ''
    let frame = 0
    function sample(requested = -1) {
      try {
        frames.push({ ms: performance.now() - start, requested, boxes: read() })
      } catch (e) {
        error = String(e)
      }
    }
    function tick() {
      sample()
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return {
      finish() {
        window.removeEventListener('pointerdown', onPointerDown, true)
        timers.forEach((id) => clearTimeout(id))
        cancelAnimationFrame(frame)
        sample()
        record(observer.takeRecords())
        observer.disconnect()
        return { frames, error, shifts }
      }
    }
  }, anchors)
  await action()
  // Cover the full animation and delayed fixture response, including one settled paint.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => setTimeout(() => requestAnimationFrame(() => resolve()), 500))
  )
  const { frames, error, shifts } = await recorder.evaluate((r) => r.finish())
  await recorder.dispose()
  const before = frames[0].boxes
  const delta = (key: 'x' | 'y' | 'height' | 'scrollTop') =>
    Math.max(
      ...frames.flatMap(({ boxes }) =>
        Object.keys(before).map((id) => Math.abs(boxes[id][key] - before[id][key]))
      )
    )
  const metrics = {
    maxDeltaX: delta('x'),
    maxDeltaY: delta('y'),
    maxHeightDelta: delta('height'),
    maxScrollTopDelta: delta('scrollTop'),
    cls: shifts.reduce((total, shift) => total + shift.value, 0)
  }
  await info.attach(name, {
    body: JSON.stringify({ name, metrics, frames, error, shifts }),
    contentType: 'application/json'
  })
  expect
    .soft(
      frames.filter((frame) => frame.requested > 0).map((frame) => frame.requested),
      name
    )
    .toEqual([16, 50, 150, 300])
  expect.soft(error, name).toBe('')
  expect
    .soft(metrics, name)
    .toEqual({ maxDeltaX: 0, maxDeltaY: 0, maxHeightDelta: 0, maxScrollTopDelta: 0, cls: 0 })
}
