import { expect, test, type Locator, type Page } from '@playwright/test'

/**
 * `test` in a browser that shows scrollbars, which Playwright hides by default. Call
 * `showScrollbarLanes` once the page is open.
 */
export const testWithScrollbars = test.extend({
  page: async ({ playwright, baseURL, viewport }, run, info) => {
    const { headless, launchOptions } = info.project.use
    const browser = await playwright.chromium.launch({
      ...launchOptions,
      headless,
      ignoreDefaultArgs: ['--hide-scrollbars']
    })
    const page = await browser.newPage({ baseURL, viewport, reducedMotion: 'reduce' })
    await run(page)
    await browser.close()
  }
})

/**
 * Gives every scroller a scrollbar that takes room, as on Windows, Linux and a Mac with a mouse. A Mac
 * may otherwise lay them over the content, where a reserved lane and a missing one look alike.
 */
export async function showScrollbarLanes(page: Page): Promise<void> {
  // A styled scrollbar always takes room; Chromium styles it only while the standard properties are auto.
  await page.addStyleTag({
    content: `
      *:not(.scrollbar-none) { scrollbar-width: auto !important; scrollbar-color: auto !important; }
      *:not(.scrollbar-none)::-webkit-scrollbar { width: 12px; height: 12px; }
    `
  })
}

/** How much of a scroller's width its scrollbar lane takes, borders excluded. */
export function laneWidth(scroller: Locator): Promise<number> {
  return scroller.evaluate((element: HTMLElement) => {
    const { borderLeftWidth, borderRightWidth } = getComputedStyle(element)
    return (
      element.offsetWidth -
      element.clientWidth -
      Number.parseFloat(borderLeftWidth) -
      Number.parseFloat(borderRightWidth)
    )
  })
}

/** Fails where the browser still draws no lane, since nothing could then be tested. */
export async function expectScrollbarsTakeRoom(scroller: Locator): Promise<void> {
  expect(await laneWidth(scroller), 'scrollbars take room').toBeGreaterThan(0)
}
