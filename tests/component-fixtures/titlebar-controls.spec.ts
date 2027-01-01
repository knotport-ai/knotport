import { expect, test, type Locator, type Page } from '@playwright/test'
import { contrastRatio, rgbaToHex, type Rgba } from '../../src/shared/color/rgba-contrast'

const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

test.use({ viewport: { width: 1300, height: 760 } })
// The first page waits for the dev server to transform the whole shell.
test.setTimeout(200_000)

type Look = { color: string; fill: string; opacity: string; outline: string; ring: string }

/** A chat with Back enabled and Forward disabled. */
async function openShell(page: Page, theme: string): Promise<void> {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  )
  await page.goto(`/fixtures.html?id=people/ConversationScrollFollow:painted&theme=${theme}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000
  })
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 120_000
  })
  // A fill read while it fades in is not the color it settles on.
  await page.addStyleTag({ content: '* { transition: none !important; }' })
}

async function setState(page: Page, state: Record<string, unknown>): Promise<void> {
  await page.evaluate(async (next) => {
    const store: string = '/src/store/index.ts'
    const { useAppStore } = await import(store)
    const { settings, ...rest } = next
    useAppStore.setState({
      ...rest,
      ...(settings ? { settings: { ...useAppStore.getState().settings, ...settings } } : {})
    })
  }, state)
}

/** Colors as painted, so a utility's oklab and main.css's srgb mix compare as the same color. */
function look(control: Locator): Promise<Look> {
  return control.evaluate((element) => {
    const context = Object.assign(document.createElement('canvas'), {
      width: 1,
      height: 1
    }).getContext('2d', { willReadFrequently: true })!
    const paint = (color: string): string => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data].join()
    }
    const style = getComputedStyle(element)
    return {
      color: paint(style.color),
      fill: paint(style.backgroundColor),
      opacity: style.opacity,
      outline: style.outlineStyle,
      ring: paint(style.outlineColor)
    }
  })
}

/** Opaque channels of a painted color. */
function rgba(color: string): Rgba {
  const [red = 0, green = 0, blue = 0, alpha = 0] = color.split(',').map(Number)
  expect(alpha).toBe(255)
  return [red, green, blue, 1]
}

const button = (page: Page, name: string): Locator =>
  page.getByRole('button', { name, exact: true })
const rail = (page: Page): Locator => page.locator('[data-app-rail-item="tasks"]')

test.describe('on a Mac', () => {
  test.use({ userAgent: MAC })

  for (const theme of ['light', 'dark']) {
    test(`controls share the rail's ink and hover (${theme})`, async ({ page }) => {
      await openShell(page, theme)
      const toggle = button(page, 'Toggle sidebar')
      const back = button(page, 'Go back')
      const forward = button(page, 'Go forward')
      const right = button(page, 'Toggle right sidebar')
      for (const tinted of [false, true]) {
        if (tinted) {
          await setState(page, {
            settings: {
              leftSidebarAppearanceMode: 'tinted',
              leftSidebarTintColor: '#7c5cff',
              leftSidebarTintOpacity: 0.2
            }
          })
          await expect(page.locator('[data-app-left-column][data-sidebar-tinted]')).toBeVisible()
        }
        for (const isFullScreen of [false, true]) {
          await setState(page, { isFullScreen })
          await expect.poll(async () => (await toggle.boundingBox())!.x).toBe(isFullScreen ? 8 : 80)
          await page.mouse.move(700, 400)
          await expect.poll(async () => (await look(rail(page))).fill).toBe('0,0,0,0')
          const rest = await look(rail(page))
          expect(await look(toggle)).toEqual(rest)
          expect(await look(back)).toEqual(rest)
          expect(await look(forward)).toEqual({ ...rest, opacity: '0.45' })
          // The right toggle stands on the glass, outside the tinted column.
          if (!tinted) {
            expect(await look(right)).toEqual(rest)
          }

          await rail(page).hover()
          await expect.poll(async () => (await look(rail(page))).fill).not.toBe('0,0,0,0')
          const hovered = await look(rail(page))
          for (const control of [toggle, back, right]) {
            await control.hover()
            await expect.poll(() => look(control)).toEqual(hovered)
          }
          await forward.hover()
          await expect.poll(() => look(forward)).toEqual({ ...rest, opacity: '0.45' })
        }
      }
    })
  }

  for (const { name, theme, tint, fill, app } of [
    { name: 'light', theme: 'light', tint: '#18181b', fill: '174,174,175,255', app: {} },
    { name: 'dark', theme: 'dark', tint: '#ffffff', fill: '96,96,96,255', app: {} },
    {
      // Its text is too pale for this tint as well.
      name: 'Solarized Light',
      theme: 'light',
      tint: '#18181b',
      fill: '173,168,157,255',
      app: {
        pluginAppThemeLight: 'match-terminal',
        terminalUseSeparateLightTheme: true,
        terminalThemeLight: 'Solarized Light'
      }
    }
  ]) {
    test(`the strongest ${name} tint keeps the arrows and the focus ring at 3:1`, async ({
      page
    }) => {
      await openShell(page, theme)
      const toggle = button(page, 'Toggle sidebar')
      const back = button(page, 'Go back')
      const tintSidebar = (opacity: number): Promise<void> =>
        setState(page, {
          settings: {
            ...app,
            leftSidebarAppearanceMode: 'tinted',
            leftSidebarTintColor: tint,
            leftSidebarTintOpacity: opacity
          }
        })
      const header = page.locator('.titlebar-left')
      await tintSidebar(0.35)
      await expect.poll(async () => (await look(header)).fill).toBe(fill)
      const surface = rgba(fill)
      await expect
        .poll(async () => contrastRatio(rgba((await look(back)).color), surface))
        .toBeGreaterThanOrEqual(3)
      const rest = await look(back)
      expect((await look(toggle)).color).toBe(rest.color)
      expect((await look(rail(page))).color).toBe(rest.color)

      await toggle.focus()
      await page.keyboard.press('Tab')
      await expect(back).toBeFocused()
      const focused = await look(back)
      expect(focused.outline).toBe('solid')
      expect(contrastRatio(rgba(focused.ring), surface)).toBeGreaterThanOrEqual(3)

      // A light tint leaves the app's own ink alone.
      await tintSidebar(0.08)
      const own = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--muted-foreground').trim()
      )
      await expect.poll(async () => rgbaToHex(rgba((await look(back)).color))).toBe(own)
      expect(own).not.toBe(rgbaToHex(rgba(rest.color)))
    })
  }

  test('the open right panel’s toggle has the same ink as the left one', async ({ page }) => {
    await openShell(page, 'light')
    await setState(page, { rightSidebarOpen: true })
    const closer = page.locator('[data-right-sidebar-open="open"] .sidebar-toggle')
    await expect(closer).toBeVisible()
    expect(await look(closer)).toEqual(await look(button(page, 'Toggle sidebar')))
  })

  test('a click leaves nothing behind once the pointer goes, and the keyboard gets a ring', async ({
    page
  }) => {
    await openShell(page, 'light')
    await setState(page, { isFullScreen: true })
    const toggle = button(page, 'Toggle sidebar')
    await page.mouse.move(700, 400)
    const rest = await look(toggle)
    await toggle.click()
    // Straight up, the way to the menu bar: the strip above the button drags the window.
    await page.mouse.move(24, 2)
    await expect.poll(() => look(toggle)).toEqual(rest)

    await toggle.focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(toggle).toBeFocused()
    expect((await look(toggle)).outline).toBe('solid')
  })
})

test.describe('on Windows', () => {
  test.use({ userAgent: WINDOWS })

  test('the application menu button hovers like the toggle beside it', async ({ page }) => {
    await openShell(page, 'light')
    const menu = button(page, 'Application menu')
    const toggle = button(page, 'Toggle sidebar')
    expect((await look(menu)).color).toBe((await look(toggle)).color)
    await toggle.hover()
    await expect.poll(async () => (await look(toggle)).fill).not.toBe('0,0,0,0')
    const hovered = await look(toggle)
    await menu.hover()
    await expect.poll(() => look(menu)).toEqual(hovered)
  })
})

test.describe('on a touch screen', () => {
  test.use({ isMobile: true, hasTouch: true, userAgent: MAC })

  test('a tap leaves no hover on the toggle', async ({ page }) => {
    await openShell(page, 'light')
    const toggle = button(page, 'Toggle sidebar')
    const rest = await look(toggle)
    await toggle.tap()
    await expect(page.locator('[data-left-column-list][data-list-folded]')).toBeAttached()
    expect(await look(toggle)).toEqual(rest)
  })
})
