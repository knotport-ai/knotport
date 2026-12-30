// Settings that open more settings under them, on the real pages, and dialogs that check or fail while
// they are open. New rows slide in and out: nothing above them moves, what is below starts and ends
// exactly where it stood, and it never turns back or jumps on the way, such as when a gap appears only
// once a slide has begun or is over. A dialog's title and buttons keep their places.
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import {
  FIXTURE_THEMES,
  measure,
  measureAsync,
  openDesktop,
  recordAsync,
  type FixtureTheme
} from './click-geometry'

test.use({ reducedMotion: 'no-preference' })
test.describe.configure({ timeout: 150_000 })

type Slide = {
  /** Where each row below the slide stood: before the press, at each held point of the slide, and after. */
  below: number[][]
  /** The furthest anything above the slide, or the width of anything at all, was from where it began. */
  drift: number
}

/**
 * Presses `trigger` and holds the slide that starts at several points. Everything is read in one go, so
 * neither a slow machine nor the timer that ends a slide has a say in what is seen.
 */
async function pressAndHold(trigger: Locator): Promise<Slide> {
  await trigger.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  return trigger.evaluate(async (element) => {
    const page = document.querySelector('[data-settings-card]')
    const rows = [
      ...(page?.querySelectorAll('[data-settings-row], [data-settings-group-heading]') ?? [])
    ].filter((row) => row.checkVisibility())
    const read = (): DOMRect[] => rows.map((row) => row.getBoundingClientRect())
    const before = read()
    const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
    const slides = (): Animation[] =>
      document.getAnimations().filter(({ effect }) => {
        const slot = effect instanceof KeyframeEffect ? effect.target : null
        return slot?.matches('[data-slot="collapse"], [data-slot="collapsible-content"]')
      })
    if (element instanceof HTMLElement) {
      element.click()
    }
    const pressed = performance.now()
    while (slides().length === 0 && performance.now() - pressed < 5000) {
      await nextTask()
    }
    const held = slides()
    const slots = held.map(({ effect }) =>
      effect instanceof KeyframeEffect ? effect.target : null
    )
    held.forEach((animation) => animation.pause())
    const frames = [before]
    for (const part of [0, 0.05, 0.1, 0.2, 0.35, 0.5, 0.7, 0.9, 0.9999]) {
      for (const animation of held) {
        const end = animation.effect?.getComputedTiming().endTime
        animation.currentTime = Number(end) * part
      }
      frames.push(read())
    }
    held.forEach((animation) => animation.finish())
    await new Promise((resolve) => setTimeout(resolve, 400))
    frames.push(read())
    const inSlot = (row: Element): boolean => slots.some((slot) => slot?.contains(row))
    const isBelow = (row: Element): boolean =>
      !inSlot(row) &&
      slots.some(
        (slot) => slot && slot.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    const kept = rows.flatMap((row, index) =>
      row.isConnected && row.checkVisibility() ? [index] : []
    )
    let drift = held.length === 0 ? Number.NaN : 0
    for (const index of kept.filter((row) => !inSlot(rows[row]))) {
      for (const frame of frames) {
        const [now, then] = [frame[index], before[index]]
        drift = Math.max(drift, Math.abs(now.x - then.x), Math.abs(now.width - then.width))
        if (!isBelow(rows[index])) {
          drift = Math.max(drift, Math.abs(now.y - then.y))
        }
      }
    }
    return {
      below: kept
        .filter((index) => isBelow(rows[index]))
        .map((index) => frames.map((frame) => frame[index].y)),
      drift
    }
  })
}

function expectSmooth({ below, drift }: Slide, name: string): void {
  expect.soft(drift, `${name}: above and beside`).toBeLessThan(0.5)
  expect.soft(below.length, `${name}: rows below`).toBeGreaterThan(0)
  for (const places of below) {
    const [before, start] = places
    const [end, after] = places.slice(-2)
    const path = JSON.stringify(places)
    expect.soft(Math.abs(start - before), `${name}: starts where it stood ${path}`).toBeLessThan(1)
    expect.soft(Math.abs(after - end), `${name}: stays where it ended ${path}`).toBeLessThan(1)
    expect.soft(Math.abs(after - before), `${name}: makes room ${path}`).toBeGreaterThan(8)
    const steps = places.slice(1).map((place, index) => (place - places[index]) * (after - before))
    expect.soft(Math.min(...steps), `${name}: never turns back ${path}`).toBeGreaterThan(-20)
  }
}

async function openSettings(page: Page, theme: FixtureTheme): Promise<void> {
  await openDesktop(page, 'app-shell/AppSettingsNavigation:navigation', theme)
  await page.evaluate(async () => {
    let settings = await window.api.settings.get()
    window.api.settings.set = async (updates) => (settings = { ...settings, ...updates })
    window.dispatchEvent(new Event('fixture-open-settings'))
  })
}

async function openPage(page: Page, id: string): Promise<Locator> {
  await page.locator(`[data-settings-nav-item="${id}"]`).click()
  const section = page.locator(`[data-settings-section="${id}"]`)
  await expect(section).toBeVisible()
  return section
}

type Press = (section: Locator) => Locator
const radio =
  (name: string | RegExp, at = 0): Press =>
  (section) =>
    section.getByRole('radio', { name, exact: true }).nth(at)
const toggle =
  (name: string): Press =>
  (section) =>
    section.getByRole('switch', { name, exact: true })

/** Page, what the press opens, and the presses that open and shut it, in either order. */
const conditional: [string, string, Press, Press][] = [
  ['appearance', 'sidebar tint', radio('Tinted'), radio('Default')],
  ['appearance', 'card motion', radio('Subtle'), radio('Expressive')],
  ['terminal', 'shell path', radio('Custom shell'), radio(/^System shell/)],
  ['terminal', 'contrast', radio('Custom'), radio('Automatic')],
  ['terminal', 'scrollback', radio('Custom', 1), radio('5000 rows')],
  [
    'mobile-emulator',
    'emulator',
    toggle('Enable mobile emulator'),
    toggle('Enable mobile emulator')
  ]
]

for (const theme of FIXTURE_THEMES) {
  test(`settings under another setting slide in and out in the ${theme} theme`, async ({
    page
  }) => {
    await openSettings(page, theme)
    for (const [id, name, first, second] of conditional) {
      const section = await openPage(page, id)
      await expect(first(section)).toBeVisible()
      await page.waitForTimeout(600)
      expectSmooth(await pressAndHold(first(section)), `${name} first`)
      expectSmooth(await pressAndHold(second(section)), `${name} back`)
    }
  })
}

/** A Mac whose notification permission is known only once the test says what it is. */
async function holdPermission(page: Page): Promise<void> {
  await page.evaluate(() => {
    const answered = (): Promise<unknown> =>
      new Promise((resolve) =>
        window.addEventListener(
          'fixture-answer',
          (event) =>
            resolve({
              state: event instanceof CustomEvent ? event.detail : 'unknown',
              authoritative: true
            }),
          { once: true }
        )
      )
    const notifications = {
      ...window.api.notifications,
      supportsSoundFiles: true,
      playSound: async () => ({ played: true }),
      getPermissionStatus: async () => ({ platform: 'darwin', supported: true, requested: true }),
      probeDelivery: answered
    }
    window.api = Object.assign(Object.create(window.api), { notifications })
  })
}

function sendAnswer(page: Page, answer: string): Promise<void> {
  return page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('fixture-answer', { detail }))
  }, answer)
}

for (const theme of FIXTURE_THEMES) {
  test(`notification settings keep their places in the ${theme} theme`, async ({ page }, info) => {
    await openSettings(page, theme)
    await holdPermission(page)
    const section = await openPage(page, 'notifications')
    const row = section.locator('[data-settings-row]').first()
    await page.waitForTimeout(600)
    // The first visit knows nothing, so the card slides in once the answer is there.
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await sendAnswer(page, 'unknown')
    const card = section.locator('[data-mac-notification-permission]')
    await expect(card).toContainText('Notification permission is unknown')

    // Every later answer changes the card's words in place.
    const anchors = {
      card: '[data-mac-notification-permission]',
      settings: '[data-mac-notification-permission] > :last-child > button',
      row: '[data-settings-section="notifications"] [data-settings-row]'
    }
    const request = card.getByRole('button', { name: 'Request permission' })
    await page.waitForTimeout(400)
    await measure(info, `${theme} request`, request, anchors, undefined, {
      includeRecentInput: true
    })
    await expect(card).toContainText('Checking notification permission')
    for (const [answer, shown] of [
      ['awaiting-decision', 'Click Allow in the macOS dialog.'],
      ['blocked', 'Notifications are off in macOS']
    ]) {
      await measureAsync(
        info,
        `${theme} ${answer}`,
        page,
        anchors,
        () => sendAnswer(page, answer),
        {
          rendered: () => expect(card).toContainText(shown)
        }
      )
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    }

    // Coming back shows the last answer at once, and a new one moves nothing.
    await openPage(page, 'shortcuts')
    await openPage(page, 'notifications')
    await expect(card).toContainText('Notifications are off in macOS', { timeout: 1000 })
    await measureAsync(
      info,
      `${theme} allowed`,
      page,
      anchors,
      () => sendAnswer(page, 'delivered'),
      {
        rendered: () => expect(card).toContainText('Notifications are enabled')
      }
    )

    // A sound from a file brings its Preview button and its volume; the menu stays where it is.
    const sound = section.getByRole('combobox')
    const choose = async (name: string): Promise<void> => {
      await sound.press('Enter')
      const option = page.getByRole('option', { name, exact: true })
      await expect(option).toBeVisible()
      expectSmooth(await pressAndHold(option), name)
      await expect(option).toHaveCount(0)
    }
    await expect(section.getByRole('slider')).toBeVisible()
    await choose('System Default')
    await expect(section.getByRole('slider')).toHaveCount(0)
    await choose('Harbor Pluck')
    await expect(section.getByRole('button', { name: 'Preview' })).toBeVisible()
  })
}

const DIALOGS = 'settings/settings-dialog-stability'

/** Sends an answer and requires the title and the buttons to hold: only their distance may change. */
async function answerDialog(
  info: TestInfo,
  page: Page,
  answer: string,
  rendered: () => Promise<unknown>,
  { still = false }: { still?: boolean } = {}
): Promise<void> {
  const anchors: Record<string, string> = {
    dialog: '[role="dialog"]',
    title: '[role="dialog"] [data-slot="dialog-title"]'
  }
  for (const [index, button] of (
    await page.locator('[data-slot="dialog-footer-actions"] button').all()
  ).entries()) {
    if (await button.isVisible()) {
      anchors[`button ${index}`] = `[data-slot="dialog-footer-actions"] > :nth-child(${index + 1})`
    }
  }
  if (still) {
    await measureAsync(info, answer, page, anchors, () => sendAnswer(page, answer), { rendered })
    return
  }
  const { frames, error } = await recordAsync(
    info,
    answer,
    page,
    anchors,
    () => sendAnswer(page, answer),
    { rendered }
  )
  expect(error).toBe('')
  const [{ boxes: before }] = frames
  for (const { boxes } of frames) {
    for (const [name, box] of Object.entries(boxes)) {
      expect(Math.abs(box.x - before[name].x), `${answer}: ${name} left`).toBeLessThan(0.5)
      expect(Math.abs(box.width - before[name].width), `${answer}: ${name} width`).toBeLessThan(0.5)
    }
    expect(Math.abs(boxes.title.y - before.title.y), `${answer}: title`).toBeLessThan(0.5)
    expect(Math.abs(boxes.dialog.y - before.dialog.y), `${answer}: top edge`).toBeLessThan(0.5)
  }
}

for (const theme of FIXTURE_THEMES) {
  test(`deleting an account holds the dialog still in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, `${DIALOGS}:deleteAccount`, theme)
    const dialog = page.getByRole('dialog')
    const field = dialog.getByRole('textbox')
    const remove = dialog.getByRole('button', { name: 'Delete account' })
    const again = dialog.getByRole('button', { name: 'Check again' })
    await expect(field).toBeDisabled()
    await page.waitForTimeout(400)
    await answerDialog(info, page, 'ready', () => expect(field).toBeFocused(), { still: true })
    await field.fill('ada@example.test')
    await remove.click()
    await answerDialog(info, page, 'refused', () => expect(dialog.getByRole('alert')).toBeVisible())
    await remove.click()
    await answerDialog(info, page, 'unknown', () => expect(again).toBeVisible())
    await expect(remove).toBeDisabled()
    // The check keeps on screen what is being checked again.
    await again.click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await answerDialog(info, page, 'blocked', () => expect(dialog).toContainText('You own Harbor'))
    await expect(field).toHaveCount(0)
    await again.click()
    await expect(dialog).toContainText('You own Harbor')
    await answerDialog(info, page, 'unreachable', () =>
      expect(dialog.getByRole('button', { name: 'Try again' })).toBeEnabled()
    )
    await dialog.getByRole('button', { name: 'Try again' }).click()
    await answerDialog(info, page, 'ready', () => expect(field).toBeFocused())
    // Each check asks for the email again, so an Enter meant for "Try again" confirms nothing.
    await expect(field).toHaveValue('')
    await expect(remove).toBeDisabled()
    await field.fill('ada@example.test')
    await expect(remove).toBeEnabled()
  })

  test(`clearing a lock holds the dialog still in the ${theme} theme`, async ({ page }, info) => {
    await openDesktop(page, `${DIALOGS}:recoverServer`, theme)
    const dialog = page.getByRole('dialog')
    const clear = page.locator('[data-slot="dialog-footer-actions"] > :last-child')
    await expect(clear).toBeDisabled()
    await page.waitForTimeout(400)
    const confirm = dialog.getByRole('checkbox')
    await answerDialog(info, page, 'eligible', () => expect(confirm).toBeVisible())
    await confirm.click()
    await clear.click()
    await expect(clear).toBeDisabled()
    await answerDialog(info, page, 'dropped', () => expect(dialog.getByRole('alert')).toBeVisible())
    await expect(clear).toBeEnabled()
  })

  test(`updating servers holds the dialog still in the ${theme} theme`, async ({ page }, info) => {
    await openDesktop(page, `${DIALOGS}:serverUpdate`, theme)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Checking')
    await page.waitForTimeout(400)
    for (const [step, shown] of [
      ['available', 'Update all (2)'],
      ['downloading', '9%'],
      ['almost', '100%'],
      ['failed', 'ran out of disk space'],
      ['current', 'All servers are up to date.'],
      ['checking', 'Checking paired servers']
    ]) {
      await answerDialog(info, page, step, () => expect(dialog).toContainText(shown))
    }
  })
}

test('a dialog that grows stays inside a short window', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 420 })
  await openDesktop(page, `${DIALOGS}:deleteAccount`)
  const dialog = page.getByRole('dialog')
  const inside = async (): Promise<void> => {
    await page.waitForTimeout(400)
    const box = await dialog.boundingBox()
    expect(box?.y).toBeGreaterThanOrEqual(15.5)
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(404.5)
  }
  await sendAnswer(page, 'ready')
  await inside()
  await dialog.getByRole('textbox').fill('ada@example.test')
  await dialog.getByRole('button', { name: 'Delete account' }).click()
  await sendAnswer(page, 'unknown')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await inside()
  // A resized window centres it again.
  await page.setViewportSize({ width: 700, height: 800 })
  await page.waitForTimeout(100)
  const box = await dialog.boundingBox()
  expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) / 2 - 400)).toBeLessThan(1)
})

/** Scrolls to `part` and requires all of it to be inside both the dialog and the window. */
async function expectReachable(page: Page, part: Locator): Promise<void> {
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

test('every part of the install dialog can be reached in a very short window', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 200 })
  await openDesktop(page, `${DIALOGS}:installServer`)
  const dialog = page.getByRole('dialog')
  const setUp = dialog.getByRole('button', { name: 'Set up' })
  await expectReachable(page, setUp)
  await sendAnswer(page, 'load-failed')
  await expect(dialog).toContainText('couldn’t load SSH hosts')
  await page.waitForTimeout(400)
  await expectReachable(page, dialog.getByText('couldn’t load SSH hosts'))
  await expectReachable(page, setUp)
  await expectReachable(page, dialog.getByRole('button', { name: 'Cancel' }))
  await expectReachable(page, dialog.getByRole('heading'))
})

test('every part of the update dialog can be reached in a very short window', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 200 })
  await openDesktop(page, `${DIALOGS}:serverUpdate`)
  const dialog = page.getByRole('dialog')
  const list = dialog.locator('.scrollbar-sleek').filter({ hasText: /^harbor/ })
  for (const [step, shown] of [
    ['many', 'Update all (20)'],
    ['failed', 'ran out of disk space']
  ]) {
    await sendAnswer(page, step)
    await expect(dialog).toContainText(shown)
    await page.waitForTimeout(400)
    await expectReachable(
      page,
      dialog.getByRole('button', { name: step === 'many' ? shown : 'Retry' })
    )
    await expectReachable(page, dialog.getByRole('heading'))
  }
  await sendAnswer(page, 'many')
  await expectReachable(page, dialog.getByText('Updating restarts these servers.'))
  await expectReachable(page, dialog.getByRole('button', { name: 'Update server' }).last())
  expect((await list.boundingBox())?.height).toBeGreaterThanOrEqual(60)
  // With room again only the list scrolls, and what surrounds it stays in view.
  await page.setViewportSize({ width: 700, height: 600 })
  await page.waitForTimeout(400)
  const overflow = (part: Locator): Promise<number> =>
    part.evaluate((element) => element.scrollHeight - element.clientHeight)
  expect(await overflow(dialog)).toBeLessThanOrEqual(0)
  expect(await overflow(list)).toBeGreaterThan(200)
})
