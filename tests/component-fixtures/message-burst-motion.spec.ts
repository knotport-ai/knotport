import { expect, test, type Page } from '@playwright/test'

// The motion itself is under test, so this file alone opts out of reduced motion.
test.use({ reducedMotion: 'no-preference' })
test.setTimeout(90_000)

type Frame = {
  height: number
  top: number
  end: number
  layers: number
  filters: number
  /** Animations the transcript itself runs: a row rising, a send flight, or the column sliding. */
  entrances: number
}

type Recording = { on: boolean; frames: Frame[] }

async function openBurst(page: Page): Promise<void> {
  await page.goto('/fixtures.html?id=people/burst/MessageBurst:messageBurst', {
    waitUntil: 'domcontentloaded',
    timeout: 60_000
  })
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 60_000
  })
}

/** Samples what was painted on every frame while `act` plays out. */
async function record(page: Page, act: () => Promise<void>, ms: number): Promise<Frame[]> {
  await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-native-chat-scroll]')!
    const recording: Recording = { on: true, frames: [] }
    Object.assign(window, { burstRecording: recording })
    const sample = (): void => {
      const layers = document.querySelectorAll<HTMLElement>('[data-burst-layers]')
      recording.frames.push({
        height: scroller.scrollHeight,
        top: scroller.scrollTop,
        end: scroller.scrollHeight - scroller.clientHeight,
        layers: layers.length,
        filters: [...layers].filter((layer) => layer.innerHTML.includes('filter: url')).length,
        entrances: document
          .getAnimations()
          .filter(
            ({ effect }) =>
              effect instanceof KeyframeEffect &&
              effect.target?.matches(
                '[data-contact-message], [data-message-flight], [data-native-chat-transcript-column]'
              )
          ).length
      })
      if (recording.on) {
        requestAnimationFrame(() => queueMicrotask(() => setTimeout(sample, 0)))
      }
    }
    sample()
  })
  await act()
  await page.waitForTimeout(ms)
  return page.evaluate(() => {
    const recording: Recording = Reflect.get(window, 'burstRecording')
    recording.on = false
    return recording.frames
  })
}

const send = (page: Page, body: string, mine = true): Promise<void> =>
  page.evaluate(
    (detail) => {
      window.dispatchEvent(new CustomEvent('fixture-burst-send', { detail }))
    },
    { body, mine }
  )

/** The transcript grows or shrinks one way, a little at a time, and stays pinned to its end. */
function expectSmooth(frames: readonly Frame[], direction: 1 | -1, maxStep: number): void {
  const steps = frames.slice(1).map((frame, index) => frame.height - frames[index]!.height)
  const moving = steps.filter((step) => step !== 0)
  expect(moving.length).toBeGreaterThan(5)
  expect(Math.min(...moving.map((step) => step * direction))).toBeGreaterThan(-1.01)
  expect(Math.max(...moving.map((step) => Math.abs(step)))).toBeLessThanOrEqual(maxStep)
  expect(Math.abs(moving[0]!)).toBeLessThanOrEqual(12)
  expect(Math.max(...frames.map(({ top, end }) => Math.abs(end - top)))).toBeLessThanOrEqual(1)
  expect(frames.at(-1)).toMatchObject({ layers: 0, filters: 0 })
  // One owner at a time: what a burst moves, the transcript's own entrance leaves alone.
  expect(Math.max(...frames.slice(1).map(({ entrances }) => entrances))).toBe(0)
}

for (const mine of [true, false]) {
  const side = mine ? 'sent' : 'received'

  test(`${side} messages slide in, fold into one bubble and open again without a jump`, async ({
    page
  }) => {
    await openBurst(page)
    const first = await record(page, () => send(page, 'hey', mine), 700)
    expect(Math.max(...first.map(({ entrances }) => entrances))).toBeGreaterThan(0)
    expect(Math.max(...first.map(({ layers }) => layers))).toBe(0)
    const burst = page.locator('[data-message-burst]').last()

    expectSmooth(await record(page, () => send(page, 'about the launch', mine), 700), 1, 14)
    await expect(burst.locator('[data-burst-badge]')).toHaveCount(0)

    expectSmooth(await record(page, () => send(page, 'who owns it', mine), 550), 1, 14)
    await send(page, 'now', mine)
    await expect(burst.locator('[data-burst-badge]')).toHaveText('4')
    await expect(burst).toHaveAttribute('data-burst-folded', 'false')
    await page.waitForTimeout(700)
    expectSmooth(await record(page, async () => {}, 3_200), -1, 26)
    await expect(burst).toHaveAttribute('data-burst-folded', 'true')
    await expect(burst.locator('[data-burst-badge]')).toHaveText('4')
    await expect(burst.locator('[data-chat-bubble]')).toHaveCount(1)
    await expect(burst.locator('[data-burst-part]')).toHaveText([
      'hey',
      'about the launch',
      'who owns it',
      'now'
    ])

    const bubble = burst.locator('[data-chat-bubble]')
    expectSmooth(await record(page, () => bubble.click(), 1_000), 1, 26)
    await expect(burst.locator('[data-message-hover-actions]')).toHaveCount(4)
    expectSmooth(
      await record(page, () => burst.locator('[data-chat-bubble]').nth(1).click(), 1_000),
      -1,
      26
    )
  })
}

test('a message sent while the first is still arriving ends that arrival', async ({ page }) => {
  await openBurst(page)
  await send(page, 'hey')
  await page.waitForTimeout(120)
  const frames = await record(page, () => send(page, 'about the launch'), 700)
  const joined = frames.findIndex(({ layers }) => layers > 0)
  expect(joined).toBeGreaterThanOrEqual(0)
  expect(Math.max(...frames.slice(joined).map(({ entrances }) => entrances))).toBe(0)
  expect(frames.at(-1)).toMatchObject({ layers: 0, filters: 0 })
})

test('reduced motion swaps the layouts with no layer or filter', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openBurst(page)
  const burst = page.locator('[data-message-burst="4"]')
  const frames = await record(page, () => burst.locator('[data-burst-badge]').click(), 500)
  expect(Math.max(...frames.map(({ layers }) => layers))).toBe(0)
  await expect(burst.locator('[data-chat-bubble]')).toHaveCount(4)
})
