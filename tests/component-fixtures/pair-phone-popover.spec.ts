import { expect, test, type Page } from '@playwright/test'
import { measure, openDesktop } from './click-geometry'

test.use({ reducedMotion: 'no-preference' })

const fixture = 'app-rail/ControlCenterPhone'
const popover = '[data-phone-pairing-popover]'
const tabBar = `${popover} > div > [data-slot="tabs"] > [role="tablist"]`
const anchors = {
  pill: '[data-control-center-trigger]',
  popover,
  header: `${popover} > div > :first-child`,
  title: `${popover} h2`,
  close: `${popover} button[aria-label="Close"]`,
  tabBar,
  pairTab: `${tabBar} > [role="tab"]:first-child`,
  pairedTab: `${tabBar} > [role="tab"]:last-child`
}

async function openPairPhone(page: Page, scene: string, theme: 'light' | 'dark') {
  await openDesktop(page, `${fixture}:${scene}`, theme)
  await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
  await page.getByRole('button', { name: 'Control center' }).click()
  await page.locator('[data-control-center-tile="phone"]').click()
  const dialog = page.getByRole('dialog', { name: 'Pair phone' })
  // With a phone paired, the panel opens on the list of phones.
  await dialog.getByRole('tab', { name: 'Pair device' }).click()
  await expect(dialog.getByRole('button', { name: 'Regenerate' })).toBeEnabled()
  // The opening animation is intentional. Sample tab and action geometry after it settles.
  await dialog.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished))
  })
  return dialog
}

const deviceScenarios = [
  [0, 'noPairedPhones'],
  [1, 'onePairedPhone'],
  [4, 'fourPairedPhones']
] as const

for (const theme of ['light', 'dark'] as const) {
  for (const [count, scene] of deviceScenarios) {
    test(`${theme}: tab switches keep Pair phone still with ${count} paired devices`, async ({
      page
    }, info) => {
      const dialog = await openPairPhone(page, scene, theme)
      const pairTab = dialog.getByRole('tab', { name: 'Pair device' })
      const pairedTab = dialog.getByRole('tab', { name: `Paired (${count})` })

      await measure(info, 'Open Paired', pairedTab, anchors)
      await expect(pairedTab).toHaveAttribute('aria-selected', 'true')
      await expect(dialog.locator('[data-phone-paired-device]')).toHaveCount(count)
      if (count === 0) {
        await expect(dialog.getByText('No phones are paired with this computer yet.')).toBeVisible()
      }
      if (count === 4) {
        const panel = dialog.getByRole('tabpanel', { name: `Paired (${count})` })
        const before = await dialog.boundingBox()
        await panel.hover()
        await page.mouse.wheel(0, 800)
        await expect.poll(() => panel.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
        await expect(dialog.getByRole('button', { name: 'Pair another device' })).toBeInViewport()
        expect(await dialog.boundingBox()).toEqual(before)
      }

      await measure(info, 'Return to Pair device', pairTab, anchors)
      await expect(pairTab).toHaveAttribute('aria-selected', 'true')
      await expect(dialog.getByRole('img', { name: 'Pairing QR' })).toBeVisible()
    })
  }

  test(`${theme}: copy, regenerate and revoke the last device keep Pair phone still`, async ({
    page
  }, info) => {
    const dialog = await openPairPhone(page, 'onePairedPhone', theme)
    await page.evaluate(() => {
      window.api.ui.writeClipboardText = async (text) => {
        sessionStorage.setItem('fixture-clipboard', text)
      }
      const regenerate = window.api.mobile.getPairingQR
      window.api.mobile.getPairingQR = async (input) => {
        await new Promise((resolve) => setTimeout(resolve, 150))
        return regenerate(input)
      }
    })
    const readClipboard = () => page.evaluate(() => sessionStorage.getItem('fixture-clipboard'))

    const copyCode = dialog.getByRole('button', { name: 'Copy code' })
    await measure(info, 'Copy code', copyCode, anchors)
    await expect.poll(readClipboard).toBe('K7M4-92QX')
    const copyLink = dialog.getByRole('button', { name: 'Copy link' })
    await measure(info, 'Copy link', copyLink, anchors)
    const originalLink = await readClipboard()
    expect(originalLink).toMatch(/^knotport:\/\/pair#fixture-demo-offer-/)
    await measure(
      info,
      'Regenerate QR',
      dialog.getByRole('button', { name: 'Regenerate' }),
      anchors
    )
    await copyLink.click()
    await expect.poll(readClipboard).not.toBe(originalLink)

    await dialog.getByRole('tab', { name: 'Paired (1)' }).click()
    const taskAccess = dialog.getByRole('switch', { name: 'Task access' })
    await expect(taskAccess).toBeChecked()
    await measure(info, 'Turn off task access', taskAccess, anchors)
    await expect(taskAccess).not.toBeChecked()
    await measure(
      info,
      'Revoke last phone',
      dialog.getByRole('button', { name: 'Revoke iPhone 16 Pro' }),
      anchors
    )
    await expect(dialog.getByRole('tab', { name: 'Paired (0)' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await expect(dialog.getByText('No phones are paired with this computer yet.')).toBeVisible()
    await measure(
      info,
      'Pair another device',
      dialog.getByRole('button', { name: 'Pair another device' }),
      anchors
    )
    await expect(dialog.getByRole('tab', { name: 'Pair device' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
  })
}

test('tab segments keep equal widths when the paired count crosses ten', async ({ page }, info) => {
  const dialog = await openPairPhone(page, 'tenPairedPhones', 'light')
  const tabs = dialog.getByRole('tab')
  const tabWidths = () =>
    tabs.evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().width))
  const before = await tabWidths()
  expect(before[0]).toBe(before[1])
  await measure(info, 'Show ten phones', dialog.getByRole('tab', { name: 'Paired (10)' }), anchors)
  await measure(
    info,
    'Revoke one of ten phones',
    dialog.getByRole('button', { name: 'Revoke iPhone 16 Pro' }),
    anchors
  )
  await expect(dialog.getByRole('tab', { name: 'Paired (9)' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  expect(await tabWidths()).toEqual(before)
})

test('a short window scrolls the Pair device panel while the tabs stay anchored', async ({
  page
}, info) => {
  await page.setViewportSize({ width: 700, height: 330 })
  const dialog = await openPairPhone(page, 'onePairedPhone', 'light')
  const panel = dialog.getByRole('tabpanel', { name: 'Pair device' })
  const bounds = await dialog.boundingBox()
  expect(bounds?.height).toBeLessThan(330)
  await panel.hover()
  await page.mouse.wheel(0, 800)
  await expect.poll(() => panel.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await expect(dialog.getByRole('button', { name: 'Get the app' })).toBeInViewport()
  expect(await dialog.boundingBox()).toEqual(bounds)
  await measure(
    info,
    'Open Paired in a short window',
    dialog.getByRole('tab', { name: 'Paired (1)' }),
    anchors
  )
  await measure(
    info,
    'Return to Pair device in a short window',
    dialog.getByRole('tab', { name: 'Pair device' }),
    anchors
  )
})
