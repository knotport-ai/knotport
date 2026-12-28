import { expect, type JSHandle, type Locator, type Page, type TestInfo } from '@playwright/test'

export type FixtureTheme = 'light' | 'dark' | 'quiet'

export const FIXTURE_THEMES: readonly FixtureTheme[] = ['light', 'dark', 'quiet']

/** Layout anchors by name; each selector's first match is measured. */
type Anchors = Record<string, string>

type MeasureOptions = {
  /** Also count the shifts Chromium attributes to the click itself (within 500 ms of input). */
  includeRecentInput?: boolean
  /** Anchors that hold the changing words themselves: free to change width, but not to move or grow taller. */
  freeWidth?: readonly string[]
}

type Box = { x: number; y: number; width: number; height: number; scrollTop: number }

type Recording = {
  frames: { ms: number; requested: number; boxes: Record<string, Box> }[]
  error: string
  shifts: { value: number; time: number }[]
  resizes: { anchor: string; width: number; height: number; time: number }[]
}

type Recorder = {
  /** How long every anchor has held still, in frames. */
  calmFrames: () => number
  finish: () => Recording
}

export async function openDesktop(page: Page, id: string, theme: FixtureTheme = 'light') {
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

/** Runs in the page: samples every anchor each frame, and between frames through a ResizeObserver. */
function startRecorder({
  selectors,
  includeRecentInput,
  waitForPress
}: {
  selectors: Anchors
  includeRecentInput: boolean
  waitForPress: boolean
}): Recorder {
  let start = performance.now()
  let error = ''
  let frame = 0
  let calm = 0
  const timers: number[] = []
  const shifts: Recording['shifts'] = []
  const resizes: Recording['resizes'] = []
  const watched = new Map<string, Element>()
  const sizes = new WeakMap<Element, { width: number; height: number }>()
  const names = new WeakMap<Element, string>()
  // The first callback for an element only reports its starting size.
  const resizeObserver = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries) {
      const next = { width: borderBoxSize[0].inlineSize, height: borderBoxSize[0].blockSize }
      const last = sizes.get(target)
      sizes.set(target, next)
      if (
        last &&
        target.isConnected &&
        (last.width !== next.width || last.height !== next.height)
      ) {
        resizes.push({ anchor: names.get(target) ?? '', ...next, time: performance.now() - start })
        calm = 0
      }
    }
  })
  const read = (): Record<string, Box> =>
    Object.fromEntries(
      Object.entries(selectors).map(([key, selector]) => {
        const element = document.querySelector(selector)
        if (!element?.getClientRects().length) {
          throw new Error(`Missing layout anchor ${key}`)
        }
        if (watched.get(key) !== element) {
          const replaced = watched.get(key)
          if (replaced) {
            resizeObserver.unobserve(replaced)
          }
          watched.set(key, element)
          names.set(element, key)
          resizeObserver.observe(element, { box: 'border-box' })
        }
        const { x, y, width, height } = element.getBoundingClientRect()
        return [key, { x, y, width, height, scrollTop: element.scrollTop }]
      })
    )
  const frames: Recording['frames'] = [{ ms: 0, requested: 0, boxes: read() }]
  const sample = (requested = -1): void => {
    try {
      const boxes = read()
      const still = JSON.stringify(boxes) === JSON.stringify(frames.at(-1)?.boxes)
      calm = still ? calm + 1 : 0
      frames.push({ ms: performance.now() - start, requested, boxes })
    } catch (e) {
      error = String(e)
    }
  }
  const onPointerDown = (): void => {
    start = performance.now()
    // Exclude Playwright scrolling to reveal a covered control. Capture before React handles the press.
    frames.splice(0, frames.length, { ms: 0, requested: 0, boxes: read() })
    shifts.length = 0
    resizes.length = 0
    for (const delay of [16, 50, 150, 300]) {
      timers.push(window.setTimeout(() => sample(delay), delay))
    }
  }
  if (waitForPress) {
    window.addEventListener('pointerdown', onPointerDown, { capture: true, once: true })
  }
  const recordShifts = (entries: PerformanceEntry[]): void => {
    for (const entry of entries) {
      const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean }
      if ((includeRecentInput || !shift.hadRecentInput) && shift.startTime >= start) {
        shifts.push({ value: shift.value, time: shift.startTime - start })
        calm = 0
      }
    }
  }
  const shiftObserver = new PerformanceObserver((list) => recordShifts(list.getEntries()))
  shiftObserver.observe({ type: 'layout-shift' })
  const tick = (): void => {
    sample()
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return {
    calmFrames: () => calm,
    finish() {
      window.removeEventListener('pointerdown', onPointerDown, true)
      timers.forEach((id) => clearTimeout(id))
      cancelAnimationFrame(frame)
      sample()
      recordShifts(shiftObserver.takeRecords())
      shiftObserver.disconnect()
      resizeObserver.disconnect()
      return { frames, error, shifts, resizes }
    }
  }
}

function nextPaint(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )
}

/** Largest move of any anchor from where it started, and every shift and resize on the way. */
export function geometryMetrics(
  { frames, shifts, resizes }: Recording,
  freeWidth: readonly string[] = []
) {
  const before = frames[0].boxes
  const delta = (key: keyof Box, ids = Object.keys(before)): number =>
    Math.max(
      ...frames.flatMap(({ boxes }) => ids.map((id) => Math.abs(boxes[id][key] - before[id][key])))
    )
  return {
    maxDeltaX: delta('x'),
    maxDeltaY: delta('y'),
    maxWidthDelta: delta(
      'width',
      Object.keys(before).filter((id) => !freeWidth.includes(id))
    ),
    maxHeightDelta: delta('height'),
    maxScrollTopDelta: delta('scrollTop'),
    resizeCount: resizes.filter(
      ({ anchor, height }) => !freeWidth.includes(anchor) || height !== before[anchor].height
    ).length,
    cls: shifts.reduce((total, shift) => total + shift.value, 0)
  }
}

export const ZERO_SHIFT: ReturnType<typeof geometryMetrics> = {
  maxDeltaX: 0,
  maxDeltaY: 0,
  maxWidthDelta: 0,
  maxHeightDelta: 0,
  maxScrollTopDelta: 0,
  resizeCount: 0,
  cls: 0
}

async function finishRecording(
  info: TestInfo,
  name: string,
  recorder: JSHandle<Recorder>
): Promise<Recording> {
  const recording = await recorder.evaluate((r) => r.finish())
  await recorder.dispose()
  await info.attach(name, {
    body: JSON.stringify({ name, metrics: geometryMetrics(recording), ...recording }),
    contentType: 'application/json'
  })
  return recording
}

/** Presses `target` and requires every anchor to keep its exact place and size throughout. */
export async function measure(
  info: TestInfo,
  name: string,
  target: Locator,
  anchors: Anchors,
  action: () => Promise<unknown> = () => target.click(),
  { includeRecentInput = false, freeWidth }: MeasureOptions = {}
): Promise<void> {
  const page = target.page()
  await target.scrollIntoViewIfNeeded()
  await nextPaint(page)
  const recorder = await page.evaluateHandle(startRecorder, {
    selectors: anchors,
    includeRecentInput,
    waitForPress: true
  })
  await action()
  // Cover the full animation and delayed fixture response, including one settled paint.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => setTimeout(() => requestAnimationFrame(() => resolve()), 500))
  )
  const recording = await finishRecording(info, name, recorder)
  expect
    .soft(
      recording.frames.filter((frame) => frame.requested > 0).map((frame) => frame.requested),
      name
    )
    .toEqual([16, 50, 150, 300])
  expect.soft(recording.error, name).toBe('')
  expect.soft(geometryMetrics(recording, freeWidth), name).toEqual(ZERO_SHIFT)
}

/**
 * Records a change no press starts, such as an answer arriving late. Recording begins at once, `action`
 * brings the change about (usually by releasing a `deferApi` call), and it ends after `calmFrames`
 * frames in a row without a move, resize or shift.
 */
export async function recordAsync(
  info: TestInfo,
  name: string,
  page: Page,
  anchors: Anchors,
  action: () => Promise<unknown>,
  { calmFrames = 20 }: { calmFrames?: number } = {}
): Promise<Recording> {
  await nextPaint(page)
  const recorder = await page.evaluateHandle(startRecorder, {
    selectors: anchors,
    includeRecentInput: true,
    waitForPress: false
  })
  await action()
  // Let the change reach the page before counting frames without one.
  await nextPaint(page)
  await expect
    .poll(() => recorder.evaluate((r) => r.calmFrames()), { message: `${name} settles` })
    .toBeGreaterThanOrEqual(calmFrames)
  return finishRecording(info, name, recorder)
}

/** `recordAsync`, requiring every anchor to keep its exact place and size throughout. */
export async function measureAsync(...args: Parameters<typeof recordAsync>): Promise<void> {
  const recording = await recordAsync(...args)
  const name = args[1]
  expect.soft(recording.error, name).toBe('')
  expect.soft(geometryMetrics(recording), name).toEqual(ZERO_SHIFT)
}

/**
 * Holds every call to one `window.api` method (such as `mcpServers.list`) until released, so late data
 * becomes a step of the test. Released calls run for real, as do later ones.
 */
export async function deferApi(page: Page, path: string) {
  const handle = await page.evaluateHandle((apiPath) => {
    const keys = apiPath.split('.')
    const method = keys.pop() ?? ''
    const owner = keys.reduce<object>((target, key) => Reflect.get(target, key), window.api)
    const original: unknown = Reflect.get(owner, method)
    if (typeof original !== 'function') {
      throw new Error(`window.api.${apiPath} is not a method`)
    }
    let released = false
    const held: (() => void)[] = []
    Reflect.set(owner, method, (...args: unknown[]) =>
      released
        ? Reflect.apply(original, owner, args)
        : new Promise((resolve, reject) => {
            held.push(() => {
              Promise.resolve(Reflect.apply(original, owner, args)).then(resolve, reject)
            })
          })
    )
    return {
      heldCalls: () => held.length,
      release: () => {
        released = true
        held.splice(0).forEach((run) => run())
      }
    }
  }, path)
  return {
    /** Waits until the page has made the call, so releasing it is what brings the data. */
    untilCalled: () =>
      expect
        .poll(() => handle.evaluate((held) => held.heldCalls()), { message: `${path} is called` })
        .toBeGreaterThan(0),
    release: () => handle.evaluate((held) => held.release())
  }
}
