import { expect, test } from '@playwright/test'

test.describe.configure({ timeout: 180000 })
for (const theme of ['light', 'dark']) {
  for (const [panels, width] of [
    ['', 1680],
    ['&hideLeft', 1280],
    ['&hideRight', 1100],
    ['&hideLeft&hideRight', 760]
  ] as const) {
    test(`centers connector consent in the ${theme} viewport at ${width}px`, async ({ page }) => {
      await page.route('**/*', (route) =>
        new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
      )
      await page.setViewportSize({ width, height: 800 })
      for (const slack of [false, true]) {
        await page.goto(
          `/fixtures.html?id=bots/AppleConnectors:fullWindow&theme=${theme}${panels}${slack ? '&slack' : ''}`,
          { waitUntil: 'commit' }
        )
        await page.locator('html[data-fixture-state=ready]').waitFor({ timeout: 90000 })
        for (const service of slack ? ['Slack'] : ['Apple Calendar', 'Apple Reminders']) {
          const trigger = page.getByRole('button', { name: `Connect ${service}`, exact: true })
          await expect(trigger).toBeVisible({ timeout: 20000 })
          await trigger.press('Enter')
          const dialog = page.getByRole('dialog', { name: service })
          await expect(dialog).toBeVisible()
          const delta = await dialog.evaluate(async (element) => {
            await document.fonts.ready
            await Promise.all(element.getAnimations().map((animation) => animation.finished))
            const box = element.getBoundingClientRect()
            return [
              Math.abs(box.x + box.width / 2 - window.innerWidth / 2),
              Math.abs(box.y + box.height / 2 - window.innerHeight / 2)
            ]
          })
          expect(Math.max(...delta)).toBeLessThanOrEqual(1)
          await dialog.getByRole('button', { name: 'Cancel' }).click()
          await expect(trigger).toBeFocused()
        }
      }
    })
  }
}
