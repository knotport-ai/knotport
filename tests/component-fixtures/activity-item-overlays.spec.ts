import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { openDesktop } from './click-geometry'

// Overlays opened from an Activity item's popover stack above both popovers (issue #392): the image
// viewer, the Waiting… and Snooze until dialogs with their menus, and a toast raised over the viewer.
// Synthetic data: an invented item with three wireframe images.
const FIXTURE = 'activity/inbox/ActivityInboxBotItemOverlays:itemPopoverWithImages'
const ACTIVITY = '[data-activity-floating-popover]'
const ITEM = '[data-bot-item-pane]'
const VIEWER = '[data-slot="dialog-content"]'

test.use({ viewport: { width: 1440, height: 900 } })

type Layered = { selector: string; z: number }

/** Every open floating layer's stacking z: popper wrappers carry their content's z-index. */
async function layers(page: Page): Promise<Layered[]> {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-radix-popper-content-wrapper], [data-slot="dialog-overlay"], [data-slot="dialog-content"]'
      )
    ].map((element) => ({
      selector:
        element.dataset.slot ??
        (element.firstElementChild instanceof HTMLElement
          ? element.firstElementChild.dataset.slot
          : undefined) ??
        'unknown',
      z: Number(getComputedStyle(element).zIndex)
    }))
  )
}

function zOf(all: Layered[], slot: string): number[] {
  return all.filter((layer) => layer.selector === slot).map((layer) => layer.z)
}

/** What paints topmost at a point, with every overlay taking pointer events again: a modal makes
 *  the layers under it click-through, which would hide a popover painted over it from a hit test. */
async function topmostAt(page: Page, x: number, y: number): Promise<string> {
  return page.evaluate(
    ([px, py]) => {
      const style = document.createElement('style')
      style.textContent = '* { pointer-events: auto !important; }'
      document.head.append(style)
      const hit = document.elementFromPoint(px!, py!)
      style.remove()
      const owner = hit?.closest(
        '[data-sonner-toast], [data-slot="select-content"], [data-slot="dialog-content"], [data-slot="dialog-overlay"], [data-bot-item-pane], [data-activity-floating-popover]'
      )
      if (!owner) {
        return hit?.tagName.toLowerCase() ?? 'none'
      }
      if (owner.hasAttribute('data-sonner-toast')) {
        return 'toast'
      }
      if (owner.hasAttribute('data-bot-item-pane')) {
        return 'item popover'
      }
      if (owner.hasAttribute('data-activity-floating-popover')) {
        return 'activity popover'
      }
      return owner.getAttribute('data-slot') ?? 'none'
    },
    [x, y]
  )
}

async function center(locator: Locator): Promise<[number, number]> {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return [box!.x + box!.width / 2, box!.y + box!.height / 2]
}

/** The item popover's scrolling list, scrolled so the wireframes show. */
async function scrollToImages(page: Page): Promise<{ scroller: Locator; scrollTop: number }> {
  const thumbnail = page.getByRole('button', { name: 'View image: p2-right-panel.png' })
  await thumbnail.scrollIntoViewIfNeeded()
  const scroller = page.locator(`${ITEM} .scrollbar-sleek`).filter({ has: thumbnail }).first()
  const scrollTop = await scroller.evaluate((element) => element.scrollTop)
  expect(scrollTop).toBeGreaterThan(0)
  return { scroller, scrollTop }
}

async function expectBothPopoversOpen(page: Page): Promise<void> {
  await expect(page.locator(ACTIVITY)).toBeVisible()
  await expect(page.locator(ITEM)).toBeVisible()
}

async function snap(page: Page, info: TestInfo, name: string): Promise<void> {
  await info.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function openViewerOnSecond(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'View image: p2-right-panel.png' }).click()
  const viewer = page.locator(VIEWER)
  await expect(viewer).toBeVisible()
  await expect(viewer.getByText('2 / 3')).toBeVisible()
  return viewer
}

/** C1: the whole image and the dock paint over both popovers. */
async function expectViewerOnTop(page: Page, viewer: Locator): Promise<void> {
  const all = await layers(page)
  const popovers = zOf(all, 'popover-content')
  expect(popovers).toHaveLength(2)
  for (const z of [...zOf(all, 'dialog-overlay'), ...zOf(all, 'dialog-content')]) {
    expect(z).toBeGreaterThan(Math.max(...popovers))
  }
  const image = viewer.locator('img').first()
  await expect(image).toBeVisible()
  for (const target of [
    image,
    viewer.getByRole('button', { name: 'Previous image' }),
    viewer.getByRole('button', { name: 'Next image' }),
    viewer.getByText('2 / 3')
  ]) {
    const [x, y] = await center(target)
    expect(await topmostAt(page, x, y)).toBe('dialog-content')
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: the image viewer opened from an Activity item stacks above both popovers`, async ({
    page
  }, info) => {
    await openDesktop(page, FIXTURE, theme)
    await expectBothPopoversOpen(page)
    const { scroller, scrollTop } = await scrollToImages(page)
    const opener = page.getByRole('button', { name: 'View image: p2-right-panel.png' })

    // C1
    const viewer = await openViewerOnSecond(page)
    await expectViewerOnTop(page, viewer)
    // View only: notes need a message box, which the item popover does not offer.
    const annotate = viewer.getByRole('button', { name: /Annotate/ })
    await expect(annotate).toHaveAttribute('aria-disabled', 'true')
    await expect(annotate).toHaveAttribute('title', 'Notes can’t be drawn on this image.')
    await snap(page, info, `${theme}-viewer-open`)

    // C2
    await page.keyboard.press('ArrowRight')
    await expect(viewer.getByText('3 / 3')).toBeVisible()
    await page.keyboard.press('ArrowLeft')
    await expect(viewer.getByText('2 / 3')).toBeVisible()

    // C3
    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
    await expectBothPopoversOpen(page)
    await expect(opener).toBeFocused()
    expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scrollTop)

    // C4: a press beside the picture, on the viewer's surround.
    await openViewerOnSecond(page)
    expect(await topmostAt(page, 24, 450)).toBe('dialog-content')
    await page.mouse.click(24, 450)
    await expect(viewer).toBeHidden()
    await expectBothPopoversOpen(page)
    await expect(opener).toBeFocused()
    expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scrollTop)
    await snap(page, info, `${theme}-viewer-closed`)
  })
}

test.describe('narrow window', () => {
  test.use({ viewport: { width: 540, height: 760 }, reducedMotion: 'reduce' })

  // C9: the same checks at 540 px with reduced motion; the dock drops its zoom group.
  test('the viewer still stacks above both popovers and closes alone', async ({ page }, info) => {
    await openDesktop(page, FIXTURE, 'light')
    await expectBothPopoversOpen(page)
    const { scroller, scrollTop } = await scrollToImages(page)
    const opener = page.getByRole('button', { name: 'View image: p2-right-panel.png' })
    const viewer = await openViewerOnSecond(page)
    await expectViewerOnTop(page, viewer)
    await snap(page, info, 'narrow-viewer-open')
    await page.keyboard.press('ArrowRight')
    await expect(viewer.getByText('3 / 3')).toBeVisible()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
    await expectBothPopoversOpen(page)
    await expect(opener).toBeFocused()
    expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scrollTop)
  })
})

test('light: Waiting… opens above the item popover, and its backdrop covers both popovers', async ({
  page
}, info) => {
  await openDesktop(page, FIXTURE, 'light')
  await page.getByRole('button', { name: 'Needs you', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Waiting…' }).click()
  const dialog = page.getByRole('dialog', { name: /waiting on\?/ })
  await expect(dialog).toBeVisible()
  const all = await layers(page)
  const top = Math.max(...zOf(all, 'popover-content'))
  for (const z of [...zOf(all, 'dialog-overlay'), ...zOf(all, 'dialog-content')]) {
    expect(z).toBeGreaterThan(top)
  }
  // The scrim is over both popovers (their headers, clear of the centered dialog), and the field
  // takes typing.
  for (const popover of [ACTIVITY, ITEM]) {
    const box = await page.locator(popover).boundingBox()
    expect(await topmostAt(page, box!.x + 40, box!.y + 16)).toBe('dialog-overlay')
  }
  await dialog.getByPlaceholder('Waiting on').fill('Design review')
  await expect(dialog.getByPlaceholder('Waiting on')).toHaveValue('Design review')
  await snap(page, info, 'light-waiting-dialog')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expectBothPopoversOpen(page)
})

test('light: Snooze until opens above the item popover, and its time Select above the dialog', async ({
  page
}, info) => {
  await openDesktop(page, FIXTURE, 'light')
  await page.getByRole('button', { name: 'Needs you', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Snooze' }).hover()
  await page.getByRole('menuitem', { name: 'Pick a time…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Snooze until' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: /Custom time/ }).click()
  await dialog.getByRole('combobox').click()
  const listbox = page.getByRole('listbox')
  await expect(listbox).toBeVisible()
  const all = await layers(page)
  const top = Math.max(...zOf(all, 'popover-content'))
  const dialogZ = Math.max(...zOf(all, 'dialog-content'))
  expect(dialogZ).toBeGreaterThan(top)
  expect(Math.max(...zOf(all, 'select-content'))).toBeGreaterThan(dialogZ)
  const [x, y] = await center(listbox)
  expect(await topmostAt(page, x, y)).toBe('select-content')
  await snap(page, info, 'light-snooze-select')
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expectBothPopoversOpen(page)
})

test('light: a toast raised while the viewer is open shows above it and takes presses', async ({
  page
}, info) => {
  await openDesktop(page, FIXTURE, 'light')
  await page.evaluate(() => {
    window.api.ui.writeClipboardImage = async () => {
      throw new Error('Synthetic clipboard refusal')
    }
  })
  await scrollToImages(page)
  const viewer = await openViewerOnSecond(page)
  await expectViewerOnTop(page, viewer)
  await viewer.getByRole('button', { name: 'Copy image' }).click()
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: /copy image/ })
  await expect(toast).toBeVisible()
  const toasterZ = await page
    .locator('[data-sonner-toaster]')
    .evaluate((element) => Number(getComputedStyle(element).zIndex))
  // Above the whole stack: the viewer and both popovers under it.
  const stack = await layers(page)
  expect(toasterZ).toBeGreaterThan(
    Math.max(...zOf(stack, 'dialog-content'), ...zOf(stack, 'popover-content'))
  )
  const close = toast.locator('[data-close-button]')
  const [x, y] = await center(close)
  expect(await topmostAt(page, x, y)).toBe('toast')
  await snap(page, info, 'light-toast-over-viewer')
  await close.click()
  await expect(toast).toHaveCount(0)
  await expect(viewer).toBeVisible()
})
