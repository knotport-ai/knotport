import { expect, type Locator, type Page } from '@playwright/test'

/** Sends the named answer to a fixture whose fake host waits for one. */
export function sendAnswer(page: Page, answer: string): Promise<void> {
  return page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('fixture-answer', { detail }))
  }, answer)
}

/** Scrolls to `part` and requires all of it to be inside both the dialog and the window. */
export async function expectReachable(page: Page, part: Locator): Promise<void> {
  await part.scrollIntoViewIfNeeded({ timeout: 5000 })
  const [box, dialog] = [await part.boundingBox(), await page.getByRole('dialog').boundingBox()]
  const name = String(part)
  const height = page.viewportSize()?.height ?? 0
  expect(box?.height, name).toBeGreaterThan(0)
  const [top, bottom] = [box?.y ?? -1, (box?.y ?? 0) + (box?.height ?? 0)]
  expect(top, `${name}: top`).toBeGreaterThanOrEqual(Math.max(0, dialog?.y ?? 0) - 0.5)
  expect(bottom, `${name}: bottom`).toBeLessThanOrEqual(
    Math.min(height, (dialog?.y ?? 0) + (dialog?.height ?? 0)) + 0.5
  )
}
