import { expect, test, type Page } from '@playwright/test'

const RECORD = 'forward-message/ForwardRecordCard:directChat'
const FORWARD = 'forward-message/ForwardAndThreadMenu:forwardDialog'
const IMAGE = 'forward-message/ForwardRecordCard:imagePreview'
const BATCH = 'forward-message/ForwardRecordCard:forwardBatch'
// The owner's window, then the app's smallest one.
const VIEWPORTS = [
  { width: 1560, height: 950 },
  { width: 600, height: 400 }
]

test.setTimeout(90_000)

async function open(page: Page, id: string, theme = 'dark'): Promise<void> {
  await page.goto(`/fixtures.html?id=${encodeURIComponent(id)}&theme=${theme}`)
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 60_000
  })
}

async function expectCentered(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.evaluate((el) =>
    Promise.all(el.getAnimations().map((animation) => animation.finished))
  )
  const { modal, viewport } = await dialog.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect()
    return { modal: { left, right, top, bottom }, viewport: { x: innerWidth, y: innerHeight } }
  })
  expect(Math.abs((modal.left + modal.right) / 2 - viewport.x / 2)).toBeLessThanOrEqual(1)
  expect(Math.abs((modal.top + modal.bottom) / 2 - viewport.y / 2)).toBeLessThanOrEqual(1)
  expect(modal.top).toBeGreaterThanOrEqual(16)
  expect(modal.bottom).toBeLessThanOrEqual(viewport.y - 16)
}

for (const viewport of VIEWPORTS) {
  const size = `${viewport.width}x${viewport.height}`

  test(`a tall forwarded record is centered and scrolls under its header at ${size}`, async ({
    page
  }) => {
    await page.setViewportSize(viewport)
    await open(page, RECORD)
    await page.locator('.message-record').click()
    await expectCentered(page)

    const dialog = page.getByRole('dialog')
    const body = dialog.locator('[data-forward-record-body]')
    await expect(dialog.locator('table')).toHaveCount(2)
    await expect(body).not.toContainText(/\*\*|`|\|---/)
    const names = await dialog
      .locator('article > b')
      .evaluateAll((all) => all.map((name) => getComputedStyle(name).color))
    expect(names).toHaveLength(4)
    expect(names.slice(2)).toEqual(names.slice(0, 2))
    expect(names[0]).not.toBe(names[1])
    await expect(body).toBeFocused()
    await page.keyboard.press('End')
    await expect(body.getByText('最后一条消息完整显示。')).toBeInViewport({ ratio: 1 })
    await expect(dialog.getByRole('heading', { name: 'Robin' })).toBeInViewport({ ratio: 1 })
    const close = dialog.getByRole('button', { name: 'Close', exact: true })
    await expect(close).toBeInViewport({ ratio: 1 })
    await close.click()
    await expect(dialog).toHaveCount(0)
  })

  test(`the forward dialog is centered at ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await open(page, FORWARD)
    await expectCentered(page)
  })

  test(`the forward batch sheet is centered at ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await open(page, BATCH)
    await expectCentered(page)
  })

  test(`a portrait image preview is centered at ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await open(page, IMAGE)
    await page.locator('[data-chat-message-image]').click()
    await expectCentered(page)
  })
}
