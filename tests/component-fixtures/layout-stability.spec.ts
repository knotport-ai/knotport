// The shared layout-stability primitives hold still through every state, in each theme, and the
// recorder that says so does catch the movement they prevent.
import { expect, test, type Page } from '@playwright/test'
import {
  FIXTURE_THEMES,
  geometryMetrics,
  measure,
  measureAsync,
  openDesktop,
  recordAsync
} from './click-geometry'
import { deferApi } from './deferred-api'
import {
  expectScrollbarsTakeRoom,
  showScrollbarLanes,
  testWithScrollbars
} from './visible-scrollbars'

const PRIMITIVES = 'ui/layout-stability'
const ROWS = 'settings/section-layout/SettingsAsyncRows'

test.use({ viewport: { width: 900, height: 900 } })

/** Every direct child of a scene's content, the content itself, and the line below. */
async function sceneAnchors(page: Page, name: string): Promise<Record<string, string>> {
  const scene = `[data-scene="${name}"]`
  const count = await page.locator(`${scene} [data-content] > *`).count()
  return {
    content: `${scene} [data-content]`,
    below: `${scene} [data-below]`,
    ...Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `item-${index + 1}`,
        `${scene} [data-content] > :nth-child(${index + 1})`
      ])
    )
  }
}

for (const theme of FIXTURE_THEMES) {
  test(`primitives hold their place in the ${theme} theme`, async ({ page }, info) => {
    await openDesktop(page, `${PRIMITIVES}:primitives`, theme)
    for (const [name, presses] of [
      ['busy', 2],
      ['swap', 2],
      ['weight', 3],
      ['weight-wrap', 2],
      ['weight-lines', 2],
      ['numeric', 2],
      ['hint', 3],
      ['notice', 2],
      ['skeleton', 2]
    ] as const) {
      const anchors = await sceneAnchors(page, name)
      const change = page.locator(`[data-scene="${name}"] [data-step]`)
      for (let press = 1; press <= presses; press++) {
        await measure(info, `${theme} ${name} ${press}`, change, anchors, undefined, {
          // A longer number starts further left inside its slot, which Chromium counts as a shift.
          includeRecentInput: name !== 'numeric'
        })
        await expect(change).toHaveAttribute('data-step', String(press))
      }
    }
  })

  test(`a late list fills its placeholders in the ${theme} theme`, async ({ page }, info) => {
    await openDesktop(page, `${ROWS}:asyncRows`, theme)
    const list = await deferApi(page, 'repos.list')
    const toggle = page.locator('[data-open-devices]')
    await toggle.click()
    await list.untilCalled()
    const group = '[data-device-list]'
    const anchors = {
      group: `${group} [data-settings-group-card]`,
      first: `${group} [data-settings-row]`,
      last: `${group} :nth-child(3 of [data-settings-row])`,
      below: '[data-below-devices]'
    }
    await expect(page.getByRole('status')).toHaveText('Loading devices')
    await measureAsync(info, `${theme} first load`, page, anchors, list.release)
    await expect(page.getByText('Build machine')).toBeVisible()
    // Leaving and coming back shows the last rows at once, while the next check is still running.
    await toggle.click()
    const recheck = await deferApi(page, 'repos.list')
    await toggle.click()
    await expect(page.getByText('Build machine')).toBeVisible()
    await recheck.untilCalled()
    await measureAsync(info, `${theme} recheck`, page, anchors, recheck.release)
  })

  test(`a late picture lands in its frame in the ${theme} theme`, async ({ page }, info) => {
    const waiting = new Map<string, () => void>()
    await page.route('**/stability-*.svg*', async (route) => {
      const { pathname, search } = new URL(route.request().url())
      const name = `${pathname}${search}`
      await new Promise<void>((resolve) => waiting.set(name, resolve))
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="80"><rect width="320" height="80" fill="teal"/></svg>'
      })
    })
    await openDesktop(page, `${PRIMITIVES}:media`, theme)
    await expect.poll(() => waiting.size).toBe(4)
    const frame = (name: string) => `[data-slot="aspect-media"]:has([data-media="${name}"])`
    const sizedPictures = {
      sized: frame('sized'),
      ratio: frame('ratio'),
      below: '[data-below]'
    }
    await measureAsync(info, `${theme} pictures arrive`, page, sizedPictures, async () => {
      waiting.get('/stability-sized.svg')?.()
      waiting.get('/stability-ratio.svg')?.()
      await expect(page.locator('[data-media-state="settled"]')).toHaveCount(2)
    })
    // A picture nothing knew the size of grows once, and is known by its second visit.
    waiting.get('/stability-unknown.svg')?.()
    waiting.get('/stability-flowing.svg?visit=1')?.()
    await expect(page.locator(frame('unknown'))).toHaveCSS('height', '80px')
    await expect(page.locator('[data-media="flowing"]')).toHaveCSS('height', '80px')
    await measure(
      info,
      `${theme} known picture returns`,
      page.locator('[data-revisit]'),
      // The flowing one comes from another address this time, and is still on its way.
      {
        unknown: frame('unknown'),
        flowing: '[data-media="flowing"]',
        below: '[data-below-unknown]'
      },
      undefined,
      { includeRecentInput: true }
    )
    await expect(page.locator('[data-revisit]')).toHaveAttribute('data-revisit', '2')
  })
}

test('the recorder catches a wider button, a pushed line and the resize itself', async ({
  page
}, info) => {
  await openDesktop(page, `${PRIMITIVES}:unstable`)
  const recording = await recordAsync(
    info,
    'unstable controls',
    page,
    {
      neighbour: '[data-unstable-neighbour]',
      button: '[data-unstable-button]',
      below: '[data-unstable-below]'
    },
    () => page.locator('[data-unstable-step]').click()
  )
  const metrics = geometryMetrics(recording)
  expect(metrics.maxDeltaX).toBeGreaterThan(50)
  expect(metrics.maxDeltaY).toBeGreaterThan(10)
  expect(metrics.maxWidthDelta).toBeGreaterThan(50)
  expect(metrics.resizeCount).toBeGreaterThan(0)
  expect(metrics.cls).toBeGreaterThan(0)
})

test('text keeps its lines when the interface font replaces its stand-in', async ({ page }) => {
  await openDesktop(page, `${PRIMITIVES}:primitives`)
  const sizes = await page.evaluate(async () => {
    const text = 'Review the workspace settings before the next release, then archive it.'
    const measured: Record<string, { width: number; height: number }> = {}
    for (const weight of [400, 600]) {
      for (const family of ['Geist', 'Geist Fallback']) {
        const faces = await document.fonts.load(`${weight} 13px "${family}"`, text)
        if (faces.length === 0) {
          return null
        }
        const line = document.createElement('span')
        line.textContent = text
        line.style.cssText = `position:absolute;white-space:nowrap;font:${weight} 13px/normal "${family}"`
        document.body.append(line)
        const { width, height } = line.getBoundingClientRect()
        measured[`${family} ${weight}`] = { width, height }
        line.remove()
      }
    }
    return measured
  })
  test.skip(sizes === null, 'This machine has no local font to stand in.')
  for (const weight of [400, 600]) {
    const font = sizes![`Geist ${weight}`]
    const standIn = sizes![`Geist Fallback ${weight}`]
    expect(standIn.height, `line height at ${weight}`).toBe(font.height)
    expect(Math.abs(standIn.width / font.width - 1), `width at ${weight}`).toBeLessThan(0.05)
  }
})

test.describe('conditional rows', () => {
  const after = { after: '#after-conditional' }

  test('leave no empty card once a search has filtered every row out', async ({ page }) => {
    await openDesktop(page, `${ROWS}:filteredRows`)
    await expect(page.locator('#card-with-a-row')).toBeVisible()
    for (const card of ['#card-without-rows', '#card-without-slots']) {
      await expect(page.locator(card)).toHaveCSS('display', 'none')
    }
    await expect(page.getByText('Microphone')).toBeVisible()
  })

  test('slide open and shut in one direction', async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await openDesktop(page, `${ROWS}:conditionalRows`)
    const toggle = page.getByRole('switch', { name: 'Enable voice' })
    const resting = await page.locator(after.after).boundingBox()
    for (const direction of [1, -1]) {
      const { frames } = await recordAsync(info, `slide ${direction}`, page, after, () =>
        toggle.click()
      )
      const places = frames.map((frame) => frame.boxes.after.y)
      const travelled = Math.abs(places.at(-1)! - places[0])
      expect(travelled).toBeGreaterThan(80)
      const steps = places.slice(1).map((place, index) => (place - places[index]) * direction)
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(0)
      // Spread over frames, not one jump. A busy machine may still skip some.
      expect(Math.max(...steps)).toBeLessThan(travelled * 0.75)
    }
    // Closed again, no divider or gap stays behind.
    expect(await page.locator(after.after).boundingBox()).toEqual(resting)
  })

  test('move once with reduced motion', async ({ page }, info) => {
    await openDesktop(page, `${ROWS}:conditionalRows`)
    const { frames } = await recordAsync(info, 'reduced motion', page, after, () =>
      page.getByRole('switch', { name: 'Enable voice' }).click()
    )
    expect(new Set(frames.map((frame) => frame.boxes.after.y)).size).toBe(2)
  })
})

testWithScrollbars('a list that starts to overflow keeps its column', async ({ page }, info) => {
  await openDesktop(page, `${PRIMITIVES}:scrollLanes`)
  await showScrollbarLanes(page)
  const change = page.locator('[data-scroll-rows]')
  const column = (lane: string) => ({ column: `[data-scroll-column="${lane}"]` })
  const plain = await recordAsync(info, 'plain', page, column('plain'), () => change.click())
  // Without a reserved lane the same change narrows the column, so the browser can show the difference.
  await expectScrollbarsTakeRoom(page.locator('[data-scroller="plain"]'))
  expect(geometryMetrics(plain).maxWidthDelta).toBeGreaterThan(0)
  for (const lane of ['scroll-stable', 'scroll-stable-both']) {
    const recording = await recordAsync(info, lane, page, column(lane), () => change.click())
    const { maxDeltaX, maxWidthDelta } = geometryMetrics(recording)
    expect({ maxDeltaX, maxWidthDelta }, lane).toEqual({ maxDeltaX: 0, maxWidthDelta: 0 })
  }
})
