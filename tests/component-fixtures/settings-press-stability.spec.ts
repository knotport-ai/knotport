// Settings controls whose words, numbers and messages change when pressed or as work goes on: a pairing
// code that is made again, a microphone test, a download that counts up, a save that is refused. Every
// step keeps the control, its neighbours and the line below exactly where they were.
import { expect, test, type Page } from '@playwright/test'
import {
  FIXTURE_THEMES,
  geometryMetrics,
  measure,
  measureAsync,
  openDesktop,
  recordAsync,
  ZERO_SHIFT
} from './click-geometry'

const SCENES = 'settings/settings-press-stability'
const below = '[data-below]'

test.use({ viewport: { width: 900, height: 1400 }, reducedMotion: 'no-preference' })
test.describe.configure({ timeout: 150_000 })

/** Lets a slide that has begun reach its end, so only what follows is measured. */
async function settle(page: Page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished)
    )
  })
}

/**
 * Words cut off or standing on each other. Text that ends in an ellipsis or at a last line is cut on
 * purpose, except in a button, a badge or a space reserved for a set of labels: those have to fit.
 */
function crampedText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const RESERVED = 'button, [data-slot="status-badge"], [data-slot="swap-label"]'
    const frame = document.getElementById('component-fixture-frame')
    if (!frame) {
      return ['no frame']
    }
    const problems: string[] = []
    const lines: { text: string; node: Node; box: DOMRect }[] = []
    const pageBox = frame.getBoundingClientRect()
    const walker = document.createTreeWalker(frame, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim()
      const parent = node.parentElement
      if (
        !text ||
        !parent ||
        parent.closest('.sr-only') ||
        !parent.checkVisibility({ checkVisibilityCSS: true })
      ) {
        continue
      }
      const range = document.createRange()
      range.selectNodeContents(node)
      const reserved = parent.closest(RESERVED)
      const cutOnPurpose = (element: Element): boolean => {
        const { textOverflow, webkitLineClamp } = getComputedStyle(element)
        return webkitLineClamp !== 'none' || (textOverflow === 'ellipsis' && !reserved)
      }
      let shown = true
      for (const box of range.getClientRects()) {
        for (
          let element: Element | null = parent;
          element && frame.contains(element);
          element = element.parentElement
        ) {
          const { overflowX, overflowY, overflowClipMargin } = getComputedStyle(element)
          const bounds = element.getBoundingClientRect()
          const spare = (Number.parseFloat(overflowClipMargin) || 0) + 1
          const across = box.left < bounds.left - spare || box.right > bounds.right + spare
          const down = box.top < bounds.top - spare || box.bottom > bounds.bottom + spare
          const cuts = (overflowX !== 'visible' && across) || (overflowY !== 'visible' && down)
          if (cuts && cutOnPurpose(element)) {
            shown = false
            break
          }
          if (cuts || (element === reserved && (across || down))) {
            problems.push(`cut: ${text}`)
            break
          }
        }
        if (box.right > pageBox.right + 1) {
          problems.push(`off the page: ${text}`)
        }
        if (shown) {
          lines.push({ text, node, box })
        }
      }
    }
    for (const [index, a] of lines.entries()) {
      for (const b of lines.slice(index + 1)) {
        const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left)
        const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top)
        // Line boxes of a tight paragraph touch; half a line is words on words.
        if (a.node !== b.node && across > 1 && down > Math.min(a.box.height, b.box.height) / 2) {
          problems.push(`on each other: ${a.text} | ${b.text}`)
        }
      }
    }
    return [...new Set(problems)]
  })
}

for (const language of ['German', 'Russian', 'Japanese']) {
  test(`every label fits its place in the smallest window in ${language}`, async ({ page }) => {
    await openDesktop(page, `${SCENES}:narrow${language}`)
    const steps = page.locator('[data-step]')
    const names = await steps.evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('data-step') ?? '')
    )
    expect(names).toEqual(['pairing', 'voice', 'numbers', 'statuses'])
    expect.soft(await crampedText(page), 'at first').toEqual([])
    for (const name of names) {
      for (let press = 1; press <= 10; press++) {
        await page.locator(`[data-step="${name}"]`).click()
        await settle(page)
        expect.soft(await crampedText(page), `${name} ${press}`).toEqual([])
      }
    }
    // The longest reason the microphone page gives can be read in full, one press away at most.
    await page.locator('[data-open-page]').click()
    const row = page.locator('[data-page] [data-settings-row]')
    const alert = row.getByRole('alert')
    await expect(row.locator('[data-slot="field-hint-row"]')).toBeVisible()
    await row
      .locator('[data-slot="notice-slot"], [data-slot="collapse"]')
      .locator('button')
      .last()
      .click()
    await expect(alert).toBeVisible()
    await settle(page)
    const whole = (): Promise<boolean> =>
      alert.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)
    if (!(await whole())) {
      await row.locator('[aria-expanded="false"][aria-controls]').press('Enter')
    }
    expect(await whole()).toBe(true)
    expect.soft(await crampedText(page), 'microphone').toEqual([])
  })
}

for (const theme of FIXTURE_THEMES) {
  test(`a pairing code keeps its place while it is made again in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, `${SCENES}:pairing`, theme)
    const next = page.locator('[data-step="pairing"]')
    const frame = page.locator('[data-pairing-qr-frame]')
    const copy = page.getByRole('button', { name: 'Copy pairing code' })
    await expect(frame).toHaveCount(0)
    // Asking for the first code opens the space it will take.
    await next.click()
    await expect(frame).toBeVisible()
    await settle(page)
    const anchors = {
      frame: '[data-pairing-qr-frame]',
      copy: 'button[aria-label="Copy pairing code"]',
      below
    }
    const code = frame.locator('img')
    const steps: [string, () => Promise<unknown>][] = [
      ['first code', () => expect(copy).toBeEnabled()],
      // The old code is gone at once: neither to scan nor to copy.
      [
        'regenerate',
        () =>
          Promise.all([
            expect(code).toHaveCount(0),
            expect(copy).toBeDisabled(),
            expect(frame.locator('.animate-pulse')).toBeVisible()
          ])
      ],
      ['longer code', () => expect(copy).toBeEnabled()],
      [
        'new address',
        () => Promise.all([expect(code).toHaveCount(0), expect(copy).toBeDisabled()])
      ],
      ['ask again', () => expect(frame.locator('.animate-pulse')).toBeVisible()],
      ['no picture', () => expect(page.getByRole('alert')).toBeVisible()],
      ['last code', () => expect(code).toBeVisible()]
    ]
    for (const [name, shown] of steps) {
      await measure(info, `${theme} ${name}`, next, anchors, undefined, {
        includeRecentInput: true
      })
      await shown()
    }
  })

  test(`a microphone test keeps one height from start to finish in the ${theme} theme`, async ({
    page
  }, info) => {
    for (const scene of ['microphoneTest', 'microphoneTestWithoutModel']) {
      await openDesktop(page, `${SCENES}:${scene}`, theme)
      const next = page.locator('[data-step="voice"]')
      const panel = page.locator('[data-test-panel]')
      for (const shown of [
        'Say a sentence',
        'Recording 0:00',
        'Recording 0:10',
        'Playing back 0:01',
        'Playing back 0:03',
        'Level looks good',
        'Very quiet',
        'Another app',
        'Say a sentence'
      ]) {
        await measure(info, `${theme} ${scene} ${shown}`, next, {
          panel: '[data-test-panel] > *',
          below
        })
        await expect(panel).toContainText(shown)
      }
    }
  })

  test(`microphones show no request for access before they are known in the ${theme} theme`, async ({
    page
  }, info) => {
    const start = async (): Promise<void> => {
      await openDesktop(page, `${SCENES}:microphone`, theme)
      await page.evaluate(() => {
        const devices = {
          enumerateDevices: () =>
            new Promise((resolve) =>
              window.addEventListener(
                'fixture-microphones',
                (event) => resolve(event instanceof CustomEvent ? event.detail : []),
                { once: true }
              )
            ),
          getUserMedia: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
          addEventListener: () => {},
          removeEventListener: () => {}
        }
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: devices })
      })
    }
    const answer = (labels: string[]) => () =>
      page.evaluate(
        (names) =>
          window.dispatchEvent(
            new CustomEvent('fixture-microphones', {
              detail: names.map((label) => ({
                kind: 'audioinput',
                deviceId: label,
                groupId: label,
                label
              }))
            })
          ),
        labels
      )
    const toggle = page.locator('[data-open-page]')
    const allow = page.getByRole('button', { name: 'Allow access' })
    const anchors = {
      row: '[data-page] [data-settings-row]',
      select: '[data-page] [role="combobox"]',
      below
    }
    const open = async (): Promise<void> => {
      await toggle.click()
      await expect(page.locator(anchors.row)).toBeVisible()
      await expect(allow).toHaveCount(0)
    }
    // Nothing is known yet, so the space is there, but not the request.
    await start()
    await open()
    await measureAsync(info, `${theme} no access yet`, page, anchors, answer([]), {
      rendered: () => expect(allow).toBeVisible()
    })
    // The reason it was refused takes the hint's place.
    await measure(info, `${theme} access refused`, allow, anchors)
    await expect(page.getByRole('alert')).toContainText('Privacy & Security')

    // Granted since: the next visit only holds the request's space, and gives it back once it has
    // looked for itself.
    await toggle.click()
    await open()
    const granted = await recordAsync(
      info,
      `${theme} access granted`,
      page,
      anchors,
      answer(['Built-in']),
      { rendered: () => expect(page.locator('[data-slot="collapse"]')).toBeHidden() }
    )
    const heights = granted.frames.map(({ boxes }) => boxes.row.height)
    expect(heights.at(-1)).toBeLessThan(heights[0])
    expect(heights, 'the row only ever shrinks').toEqual([...heights].sort((a, b) => b - a))

    // From then on, also after a restart, there is neither a request nor room for one.
    await start()
    await open()
    await measureAsync(info, `${theme} microphones arrive`, page, anchors, answer(['Built-in']))
    await expect(allow).toHaveCount(0)
  })

  test(`a download and a countdown move nothing beside them in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, `${SCENES}:numbers`, theme)
    const next = page.locator('[data-step="numbers"]')
    const anchors = {
      about: '[class*="container/about-status"]',
      check: '[class*="container/about-status"] button',
      confirm: '[data-confirm-this-device]',
      device: '[data-current-device-pending-review]',
      below
    }
    for (const shown of ['Checking', 'Up to date']) {
      await measure(info, `${theme} ${shown}`, next, anchors)
      await expect(page.locator(anchors.about)).toContainText(shown)
    }
    // A download has no button of its own; its words keep their place as the number grows.
    await next.click()
    const { check: _check, ...downloading } = anchors
    for (const percent of [9, 10, 99, 100]) {
      await measure(info, `${theme} ${percent}%`, next, downloading)
      await expect(page.locator(anchors.about)).toContainText(`${percent}%`)
    }
  })

  test(`a status that changes leaves the rest of its row alone in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, `${SCENES}:statuses`, theme)
    const next = page.locator('[data-step="statuses"]')
    const connection = '[data-settings-row]:has([data-slot="swap-label"])'
    const anchors = {
      connection,
      manage: `${connection} button`,
      detail: `${connection} .flex-1`,
      task: 'div:has(> p + p)',
      switch: '[role="switch"]',
      agent: '[data-agent-chip] .truncate',
      below
    }
    for (const shown of ['Syncing', 'Needs reconnect', 'Sync error', 'Disconnected']) {
      await measure(info, `${theme} ${shown}`, next, anchors, undefined, {
        includeRecentInput: true
      })
      await expect(page.locator(connection).getByText(shown, { exact: true })).toBeVisible()
    }
  })

  test(`a refused save and a kept script report in place in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, `${SCENES}:forms`, theme)
    const command = page.getByRole('textbox', { name: 'Command' })
    const save = page.getByRole('button', { name: 'Save formatter' })
    const form = 'form'
    const anchors = {
      form,
      save: `${form} button[type="submit"]`,
      script: 'textarea[aria-label="Setup"]',
      below
    }
    await command.fill('npx prettier --stdin-filepath "${file}"')
    await measure(info, `${theme} refused save`, save, anchors, undefined, {
      includeRecentInput: true
    })
    await expect(page.getByRole('alert')).toHaveText('Could not save formatter settings.')
    await measure(info, `${theme} kept save`, save, anchors, undefined, {
      includeRecentInput: true
    })
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(save).toBeDisabled()

    const script = page.getByRole('textbox', { name: 'Setup' })
    const recording = await recordAsync(
      info,
      `${theme} script kept`,
      page,
      anchors,
      () => script.fill('pnpm install'),
      { rendered: () => expect(page.getByText('Saved', { exact: true })).toBeVisible() }
    )
    expect(recording.error).toBe('')
    expect(geometryMetrics(recording)).toEqual(ZERO_SHIFT)
  })
}
