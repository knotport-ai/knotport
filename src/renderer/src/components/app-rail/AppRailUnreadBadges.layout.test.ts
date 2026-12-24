import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// Run against the fixture server to measure real rendered geometry in isolated Chromium.
const fixtureOrigin = process.env.KNOTPORT_TEST_APP_RAIL_FIXTURE_ORIGIN
const shotsDirectory = process.env.KNOTPORT_TEST_APP_RAIL_SHOTS

for (const theme of ['light', 'dark'] as const) {
  it.runIf(Boolean(fixtureOrigin))(
    `keeps both rail icons fixed through chat and approval badge transitions in ${theme}`,
    async () => {
      const { chromium } = await import('playwright')
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage({
          viewport: { width: 1220, height: 760 },
          deviceScaleFactor: 2,
          reducedMotion: 'reduce'
        })
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        const url = new URL('/fixtures.html', fixtureOrigin)
        url.searchParams.set('id', 'app-rail/AppRailUnreadBadges:chatWithRail')
        url.searchParams.set('theme', theme)
        await page.goto(url.href, { timeout: 90_000 })
        await page.waitForFunction(
          () => ['ready', 'error'].includes(document.documentElement.dataset.fixtureState ?? ''),
          undefined,
          { timeout: 90_000 }
        )
        expect(
          await page.evaluate(() => document.documentElement.dataset.fixtureError)
        ).toBeUndefined()
        await page.getByText('I updated the release notes and linked the checklist.').waitFor()
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => window.devicePixelRatio)).toBe(2)
        expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
          theme === 'dark'
        )

        const chat = page.locator('[data-app-rail-item="workspaces"]')
        const bell = page.locator('[data-app-rail-item="activity"]')
        const chatBadge = chat.locator('[data-unread-message-pill]')
        const bellBadge = bell.locator('[data-unread-message-pill]')
        const positions = () =>
          Promise.all(
            [chat, bell].map((button) =>
              button.locator(':scope > [data-app-rail-icon]').boundingBox()
            )
          )
        const before = await positions()
        expect(before.every((box) => box && box.width > 0 && box.height > 0)).toBe(true)
        expect(await chatBadge.count()).toBe(0)
        expect(await bellBadge.count()).toBe(0)
        const emit = (event: string) =>
          page.evaluate((name) => window.dispatchEvent(new Event(name)), event)
        const screenshot = async (name: string): Promise<void> => {
          if (shotsDirectory) {
            await mkdir(shotsDirectory, { recursive: true })
            await page.screenshot({ path: join(shotsDirectory, name), animations: 'disabled' })
          }
        }

        await emit('fixture:receive-group-mention')
        await chatBadge.waitFor()
        expect(await chatBadge.textContent()).toBe('1')
        expect(await chatBadge.evaluate((el) => getComputedStyle(el).position)).toBe('absolute')
        expect(await bellBadge.count()).toBe(0)
        expect(await positions()).toEqual(before)
        await screenshot(
          theme === 'light'
            ? '01-apprail-mention-badge-light.png'
            : '02-apprail-mention-badge-dark.png'
        )

        await emit('fixture:read-group')
        await chatBadge.waitFor({ state: 'hidden' })
        expect(await positions()).toEqual(before)

        await emit('fixture:request-approval')
        await bellBadge.waitFor()
        expect(await bellBadge.textContent()).toBe('1')
        expect(await bellBadge.evaluate((el) => getComputedStyle(el).position)).toBe('absolute')
        expect(await chatBadge.count()).toBe(0)
        expect(await positions()).toEqual(before)
        await bell.click()
        await page.getByText('Approve publishing the release checklist to Linear').waitFor()
        const approval = page.locator('[data-connector-approval]')
        const statusIcon = approval.getByRole('img', { name: 'Decision needed' })
        expect(await statusIcon.getAttribute('data-bot-item-status')).toBe('needs_you')
        expect(await statusIcon.getAttribute('fill')).toBe('none')
        expect(await statusIcon.locator('title').textContent()).toBe('Decision needed')
        expect(await approval.innerText()).not.toContain('Decision needed')
        expect(await approval.evaluate((row) => getComputedStyle(row).backgroundColor)).toBe(
          'rgba(0, 0, 0, 0)'
        )
        const decline = await approval.getByRole('button', { name: 'Decline' }).boundingBox()
        const approve = await approval.getByRole('button', { name: 'Approve once' }).boundingBox()
        expect(decline).not.toBeNull()
        expect(approve).not.toBeNull()
        expect(decline?.y).toBe(approve?.y)
        await screenshot(
          theme === 'light'
            ? '03-apprail-agent-need-bell-light.png'
            : '04-apprail-agent-need-bell-dark.png'
        )
        await page.keyboard.press('Escape')

        await emit('fixture:resolve-approval')
        await bellBadge.waitFor({ state: 'hidden' })
        expect(await positions()).toEqual(before)
        expect(errors).toEqual([])
      } finally {
        await browser.close()
      }
    },
    180_000
  )
}
