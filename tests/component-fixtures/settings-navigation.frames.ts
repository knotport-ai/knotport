import { expect, test, type Page, type TestInfo } from '@playwright/test'

type SettingsFrame = {
  elapsed: number
  opacity: number
  transform: string | null
  shellTop: number | null
  sidebar: boolean
  pane: boolean
  heading: string | null
}

async function recordFrames(
  page: Page,
  eventType: 'click' | 'fixture-open-settings',
  paneId: string
) {
  const recorder = await page.evaluateHandle(
    ({ eventType, paneId }) => {
      const samples = new Promise<SettingsFrame[]>((resolve) => {
        window.addEventListener(
          eventType,
          () => {
            const started = performance.now()
            const frames: SettingsFrame[] = []
            const sample = (timestamp: number): void => {
              const shell = document.querySelector('.settings-view-shell')
              const sidebar = shell?.querySelector('[data-settings-sidebar]')
              const pane = shell?.querySelector(`[data-settings-section="${paneId}"]`)
              const heading = pane?.querySelector('[data-settings-page-heading] h1')
              // Measure effective opacity, including compositing on any ancestor.
              let opacity = heading ? 1 : 0
              for (let node = heading; node; node = node.parentElement) {
                opacity *= Number(getComputedStyle(node).opacity)
              }
              const elapsed = Math.max(0, timestamp - started)
              frames.push({
                elapsed,
                opacity,
                transform: shell ? getComputedStyle(shell).transform : null,
                shellTop: shell?.getBoundingClientRect().top ?? null,
                sidebar: Boolean(sidebar?.checkVisibility()),
                pane: Boolean(pane?.checkVisibility() && pane.lastElementChild?.childElementCount),
                heading: heading?.textContent?.trim() ?? null
              })
              if (elapsed >= 400) {
                resolve(frames)
              } else {
                requestAnimationFrame(sample)
              }
            }
            requestAnimationFrame(sample)
          },
          { capture: true, once: true }
        )
      })
      return { samples }
    },
    { eventType, paneId }
  )

  return async () => {
    const frames = await recorder.evaluate(({ samples }) => samples)
    await recorder.dispose()
    return frames
  }
}

async function expectFrames(
  testInfo: TestInfo,
  name: string,
  frames: SettingsFrame[],
  heading: string
): Promise<void> {
  await testInfo.attach(name, { body: JSON.stringify(frames), contentType: 'application/json' })
  expect(frames.length).toBeGreaterThan(1)
  expect(frames.at(-1)?.elapsed).toBeGreaterThanOrEqual(400)
  for (const frame of frames) {
    expect(frame, `Settings frame at ${frame.elapsed.toFixed(1)} ms`).toMatchObject({
      sidebar: true,
      pane: true,
      opacity: 1,
      transform: 'none',
      shellTop: frames[0].shellTop,
      heading
    })
  }
}

async function openFixture(page: Page, theme: 'light' | 'dark', pending = false): Promise<void> {
  await page.emulateMedia({ colorScheme: theme })
  await page.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => route.abort()
  )
  await page.goto(
    `/fixtures.html?id=app-shell/AppSettingsNavigation:navigation&theme=${theme}${pending ? '&pending' : ''}`
  )
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 45_000
  })
  await expect(page.locator('[data-knotport-status-bar]')).toBeVisible()
}

for (const theme of ['light', 'dark'] as const) {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`paints first open, reopen and pane changes in ${theme} with motion ${reducedMotion}`, async ({
      page
    }, testInfo) => {
      await page.emulateMedia({ reducedMotion })
      await openFixture(page, theme)

      await page.locator('[data-app-rail-item="account"]').click()
      const first = await recordFrames(page, 'click', 'general')
      await page.getByRole('menuitem', { name: /^Settings(?:\s|$)/ }).click()
      await expectFrames(testInfo, 'first-open', await first(), 'General')
      await expect(page.getByRole('switch', { name: 'Preview tabs' })).toBeVisible()

      await page.getByRole('button', { name: 'Back to app' }).click()
      await expect(page.locator('.settings-view-shell')).toHaveCount(0)
      const reopen = await recordFrames(page, 'fixture-open-settings', 'general')
      // Simulate the native menu/Cmd+, IPC channel at the preload boundary.
      await page.evaluate(() => window.dispatchEvent(new Event('fixture-open-settings')))
      await expectFrames(testInfo, 'reopen', await reopen(), 'General')

      const sidebar = page.locator('[data-settings-sidebar]')
      for (const [id, title] of [
        ['knotport-account', 'Knotport Account'],
        ['integrations', 'Integrations'],
        ['bots', 'Bots'],
        ['appearance', 'Appearance'],
        ['general', 'General']
      ]) {
        const switchPane = await recordFrames(page, 'click', id)
        await sidebar.getByRole('button', { name: title, exact: true }).click()
        await expectFrames(testInfo, id, await switchPane(), title)
      }

      const folder = await recordFrames(page, 'click', 'general')
      await page.getByRole('button', { name: /Workspace folder/ }).click()
      await expectFrames(testInfo, 'general-folder', await folder(), 'Workspace folder')
    })
  }
}

test('paints General while the initial preferences read is pending', async ({ page }, testInfo) => {
  await openFixture(page, 'light', true)
  const first = await recordFrames(page, 'fixture-open-settings', 'general')
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-open-settings')))
  await expectFrames(testInfo, 'pending-preferences', await first(), 'General')
  await expect(page.getByText('~/knotport/workspaces')).toBeVisible()

  await page.evaluate(() => window.dispatchEvent(new Event('fixture-finish-settings-read')))
  await expect(page.getByText('/home/fixture/knotport/workspaces')).toBeVisible()
})
