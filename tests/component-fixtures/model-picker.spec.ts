import { expect, test, type Page } from '@playwright/test'
import { openDesktop } from './click-geometry'

// The chat's model picker holds one shape through every agent, model and state, and its effort slider
// follows the pointer, springs to a stop, and simply jumps there with reduced motion.
const FIXTURE = 'native-chat/session/options/controls/NativeChatModelPickerStates:everyState'
const POPOVER = '[data-slot="popover-content"]'

test.use({ viewport: { width: 760, height: 760 } })

const THEMES = [
  { name: 'light', theme: 'quiet', dark: false },
  { name: 'dark', theme: 'dark', dark: true }
] as const

async function openPicker(
  page: Page,
  dark = false,
  fixture = FIXTURE,
  surface = POPOVER
): Promise<void> {
  await openDesktop(page, fixture, dark ? 'dark' : 'quiet')
  if (dark) {
    await page.evaluate(() => (document.documentElement.dataset.appIcon = 'quiet'))
  }
  await expect(page.locator(surface)).toBeVisible()
  // The popover's own entrance scales it; measure it at rest.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .map((animation) =>
          animation.effect?.getTiming().iterations === Infinity ? null : animation.finished
        )
    )
  )
}

type Box = { left: number; top: number; width: number; height: number }

/** The picker and each part of it that a change of model or agent could move. */
async function boxes(page: Page, surface = POPOVER): Promise<Record<string, Box>> {
  return page.evaluate(
    (parts) =>
      Object.fromEntries(
        Object.entries(parts).flatMap(([name, selector]) => {
          const box = document.querySelector(selector)?.getBoundingClientRect()
          return box
            ? [[name, { left: box.left, top: box.top, width: box.width, height: box.height }]]
            : []
        })
      ),
    {
      popover: surface,
      rail: `${surface} [role="tablist"]`,
      search: `${surface} [data-cmdk-input-wrapper]`,
      searchField: `${surface} [cmdk-input]`,
      card: `${surface} [data-agent-picker-card]`,
      slider: `${surface} [data-effort-slider]`,
      footer: `${surface} [data-agent-picker-apply-footer]`
    }
  )
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name })
const slider = (page: Page) => page.getByRole('slider', { name: 'Effort' })
const chip = (page: Page, name: string) => page.locator(POPOVER).getByRole('button', { name })
const card = (page: Page) => page.locator(`${POPOVER} [data-agent-picker-card]`)

for (const { name, dark } of THEMES) {
  test(`holds one shape through every agent, model and state (${name})`, async ({
    page
  }, testInfo) => {
    await openPicker(page, dark)
    const start = await boxes(page)
    expect(Object.keys(start)).toHaveLength(7)
    expect(start.popover).toMatchObject({ width: 496, height: 432 })
    const unmoved = async (state: string): Promise<void> => {
      expect(await boxes(page), state).toEqual(start)
      // Tints fade in; the picture shows them settled.
      await page.waitForTimeout(250)
      await page.screenshot({ path: testInfo.outputPath(`${state}.png`) })
    }

    await expect(slider(page)).toHaveAttribute('aria-valuemax', '4')
    await expect(chip(page, 'Ultracode')).toBeVisible()
    await expect(chip(page, 'Fast')).toBeVisible()
    await unmoved('1-five-levels-ultracode-fast')

    await chip(page, 'Ultracode').click()
    await chip(page, 'Fast').click()
    await expect(slider(page)).toHaveAttribute('aria-valuetext', 'High')
    await unmoved('1b-ultracode-and-fast-on')

    await page.getByRole('option', { name: 'Haiku 4.5' }).click()
    await expect(slider(page)).toHaveAttribute('aria-disabled', 'true')
    await expect(chip(page, 'Fast')).toHaveCount(0)
    await unmoved('1c-same-agent-model-without-levels')

    await tab(page, 'Codex').click()
    await expect(slider(page)).toHaveAttribute('aria-valuemax', '7')
    await expect(chip(page, 'Fast')).toBeVisible()
    await expect(chip(page, 'Ultracode')).toHaveCount(0)
    await unmoved('2-eight-levels-fast')

    await tab(page, 'Antigravity').click()
    await expect(slider(page)).toHaveAttribute('aria-disabled', 'true')
    await expect(card(page).getByRole('button')).toHaveCount(0)
    await unmoved('3-no-levels-no-fast')

    await tab(page, 'OpenCode').click()
    await expect(card(page).locator('[data-agent-picker-skeleton]')).toBeVisible()
    await expect(card(page).getByRole('status')).toHaveText('Loading models…')
    await unmoved('4-loading')

    await tab(page, 'Codex').click()
    await page.getByRole('combobox').fill('no such model')
    await expect(card(page).getByText('No models match your search.')).toBeVisible()
    await unmoved('5-empty-search')
    await page.getByRole('combobox').fill('')

    // In use, browsed and hovered each look like themselves, all on screen at once.
    await tab(page, 'Antigravity').hover()
    // A tint read while it fades in would differ from any other.
    await page.waitForTimeout(250)
    const looks = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[role="tab"]')].slice(0, 3).map((agent) => ({
        agent: agent.getAttribute('aria-label'),
        inUse: agent.querySelector('[data-agent-in-use]') !== null,
        fill: getComputedStyle(agent).backgroundColor
      }))
    )
    expect(looks.map(({ inUse }) => inUse)).toEqual([true, false, false])
    expect(new Set(looks.map(({ fill }) => fill)).size).toBe(3)
    await unmoved('6-in-use-browsed-hovered')

    await chip(page, 'Apply').click()
    await expect(page.locator(POPOVER)).toHaveCount(0)
    await page.locator('[data-size="composer-model"]').click()
    await expect(page.locator(POPOVER)).toContainText('Switches to Codex after this reply')
    await expect(chip(page, 'Cancel')).toBeVisible()
    await page.waitForTimeout(400)
    await unmoved('7-queued-switch')
  })
}

for (const { name, dark } of THEMES) {
  test(`the launch dropdown holds the same shape through every agent and search (${name})`, async ({
    page
  }, testInfo) => {
    const dropdown = '[data-slot="dropdown-menu-content"]'
    await openPicker(page, dark, 'agent/AgentLaunchPicker:dropdownClaude', dropdown)
    const start = await boxes(page, dropdown)
    expect(Object.keys(start)).toEqual([
      'popover',
      'rail',
      'search',
      'searchField',
      'card',
      'slider'
    ])
    const agents = await page.getByRole('tab').all()
    expect(agents.length).toBeGreaterThan(4)
    for (const agent of agents) {
      await agent.click()
      const label = await agent.getAttribute('aria-label')
      await expect(agent).toHaveAttribute('aria-selected', 'true')
      expect(await boxes(page, dropdown), label ?? '').toEqual(start)
    }
    for (const query of ['gpt', 'no such model', '']) {
      await page.getByRole('combobox').fill(query)
      expect(await boxes(page, dropdown), `search "${query}"`).toEqual(start)
    }
    await page.waitForTimeout(250)
    await page.screenshot({ path: testInfo.outputPath('launch-dropdown.png') })
  })
}

/** The models a person can see whole in the list, and whether its bottom edge cuts through one. */
const wholeModels = (page: Page): Promise<{ whole: number; cut: boolean }> =>
  page.evaluate(() => {
    const list = document.querySelector('[data-agent-picker-card] [cmdk-list]')!
    const { top, bottom } = list.getBoundingClientRect()
    const rows = [...list.querySelectorAll('[cmdk-item]')].map((row) => row.getBoundingClientRect())
    const whole = rows.filter((row) => row.top >= top - 0.5 && row.bottom <= bottom + 0.5)
    return {
      whole: whole.length,
      cut: rows.some((row) => row.top < bottom - 0.5 && row.bottom > bottom + 0.5)
    }
  })

for (const { fixture, agent, height } of [
  { fixture: 'everyState', agent: 'Codex', height: 430 },
  { fixture: 'everyState', agent: 'Codex', height: 330 },
  { fixture: 'optionRowAndFastCommand', agent: 'Claude', height: 440 },
  { fixture: 'optionRowAndFastCommand', agent: 'Claude', height: 330 }
]) {
  test(`keeps four whole models in a ${height}px window (${fixture})`, async ({ page }) => {
    await page.setViewportSize({ width: 760, height })
    await openPicker(page, false, FIXTURE.replace('everyState', fixture))
    await tab(page, agent).click()
    const { popover, footer } = await boxes(page)
    expect(popover.height).toBeLessThan(432)
    expect(footer.top + footer.height).toBeCloseTo(popover.top + popover.height, 1)
    const { whole, cut } = await wholeModels(page)
    expect(whole).toBeGreaterThanOrEqual(4)
    expect(cut).toBe(false)
    const parts = await page.evaluate(() =>
      ['[data-agent-picker-list]', '[data-option-id="thinking"]', '[data-effort-slider]'].flatMap(
        (selector) => {
          const box = document.querySelector(selector)?.getBoundingClientRect()
          return box ? [{ top: box.top, bottom: box.bottom, height: box.height }] : []
        }
      )
    )
    // The list, its option row and the slider follow one another; the list is whole rows, four or more.
    expect((parts[0].height - 4) % 32).toBeCloseTo(0, 1)
    expect(parts[0].height).toBeGreaterThanOrEqual(4 + 4 * 32)
    for (let next = 1; next < parts.length; next++) {
      expect(parts[next].top).toBeGreaterThanOrEqual(parts[next - 1].bottom)
    }
    // Whatever no longer fits is a scroll away, over the bottom row.
    await slider(page).scrollIntoViewIfNeeded()
    const effort = (await slider(page).boundingBox())!
    expect(effort.y + effort.height).toBeLessThanOrEqual(footer.top)
  })
}

test('a launch menu short of room keeps four whole models above its option row', async ({
  page
}) => {
  await openDesktop(page, 'agent/AgentLaunchSetupPanel:shortWithOptionRow', 'quiet')
  await expect(page.getByRole('switch')).toBeVisible()
  // The prompt loads on its own and takes the room the list gives up.
  await expect(page.locator('[data-short-menu] [contenteditable]')).toBeVisible()
  const { whole, cut } = await wholeModels(page)
  expect(whole).toBeGreaterThanOrEqual(4)
  expect(cut).toBe(false)
  const row = await page.locator('[data-option-id="thinking"]').boundingBox()
  const list = await page.locator('[data-agent-picker-list]').boundingBox()
  expect(row!.y).toBeGreaterThanOrEqual(list!.y + list!.height)
  // The card clips what overflows it, so its last row has to end above the slider that follows it.
  const effort = await slider(page).boundingBox()
  expect(row!.y + row!.height).toBeLessThan(effort!.y)
})

test('Enter on a control beside the models works it, and leaves the highlighted model alone', async ({
  page
}) => {
  await openPicker(page, false, FIXTURE.replace('everyState', 'optionRowAndFastCommand'))
  const search = page.getByRole('combobox')
  const picked = page.locator(`${POPOVER} [cmdk-item][data-current="true"]`)
  await expect(picked).toContainText('Sonnet 5.6')
  await search.press('ArrowDown')
  await expect(page.locator(`${POPOVER} [cmdk-item][data-selected="true"]`)).toContainText(
    'Sonnet 5.5'
  )

  const thinking = page.getByRole('switch', { name: 'Thinking' })
  await thinking.press('Enter')
  await expect(thinking).toBeChecked()
  await expect(picked).toContainText('Sonnet 5.6')

  const fast = card(page).getByRole('button', { name: 'Toggle fast mode' })
  await expect(fast).toHaveText('Fast')
  // As small as the chips beside it.
  await expect(fast).toHaveCSS('height', '22px')
  const ink = await chip(page, 'Ultracode').evaluate((other) => getComputedStyle(other).fontSize)
  await expect(fast).toHaveCSS('font-size', ink)
  await fast.press('Enter')
  await expect(page.locator('[data-invoked="fastMode"]')).toHaveCount(1)
  await expect(page.locator('[data-size="composer-model"]')).toContainText('Sonnet 5.6')
})

test('Enter in the speed menu picks a speed, and leaves the picker open with nothing applied', async ({
  page
}) => {
  await openPicker(page, false, FIXTURE.replace('everyState', 'speedMenu'))
  await tab(page, 'Codex').click()
  const search = page.getByRole('combobox')
  await search.focus()
  // The row Enter would submit from the search field.
  const current = page.locator(`${POPOVER} [cmdk-item][data-selected="true"][data-current="true"]`)
  await expect(current).toContainText('GPT-6.2-Sol')
  await expect(page.getByRole('button', { name: 'Apply' })).toBeEnabled()

  const speed = card(page).getByRole('button', { name: 'Speed' })
  await speed.press('Enter')
  const option = (name: string) => page.getByRole('menuitemradio', { name })
  await expect(option('Standard')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(option('Fast')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(option('Flex')).toBeFocused()
  await expect(current).toHaveCount(1)
  await page.keyboard.press('Enter')

  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(card(page).getByRole('button', { name: 'Speed: Flex' })).toBeVisible()
  await expect(current).toContainText('GPT-6.2-Sol')
  await expect(page.locator(POPOVER)).toBeVisible()
  // Still only staged: the chat's own button names the model it runs.
  await expect(page.getByRole('button', { name: 'Apply' })).toBeEnabled()
  await expect(page.locator('[data-size="composer-model"]')).toContainText('Sonnet 5.6')
})

/** The thumb's centre along the track, from 0 at the first stop to 1 at the last. */
const thumbAt = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const run = document.querySelector('[data-effort-slider]')!.getBoundingClientRect()
    const thumb = document.querySelector('.effort-slider-thumb')!.getBoundingClientRect()
    return (thumb.left + thumb.width / 2 - run.left - 9) / (run.width - 18)
  })

async function trackPoint(page: Page, ratio: number): Promise<[number, number]> {
  const box = (await slider(page).boundingBox())!
  return [box.x + 9 + (box.width - 18) * ratio, box.y + box.height / 2]
}

test('follows a drag, then springs past the nearest stop and settles on it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openPicker(page)
  await page.waitForTimeout(400)
  const [startX, y] = await trackPoint(page, 0.5)
  const [heldX] = await trackPoint(page, 0.68)
  await page.mouse.move(startX, y)
  await page.mouse.down()
  // Read inside the move's own task: no frame has passed in which the thumb could catch up.
  const during = await page.evaluate(() => {
    const track = document.querySelector<HTMLElement>('[data-effort-slider]')!
    const run = track.getBoundingClientRect()
    return [0.9, 0.05, 0.63, 0.3].map((ratio) => {
      track.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerId: 1,
          clientX: run.left + 9 + (run.width - 18) * ratio
        })
      )
      const thumb = document.querySelector('.effort-slider-thumb')!.getBoundingClientRect()
      return {
        off: Math.abs((thumb.left + thumb.width / 2 - run.left - 9) / (run.width - 18) - ratio),
        readout: document.querySelector('[data-effort-readout]')!.textContent,
        level: track.getAttribute('aria-valuetext')
      }
    })
  })
  expect(Math.max(...during.map(({ off }) => off))).toBeLessThan(0.002)
  expect(during.map(({ readout }) => readout)).toEqual(['Max', 'Low', 'XHigh', 'Med'])
  expect(during.map(({ level }) => level)).toEqual(['Max', 'Low', 'Extra high', 'Medium'])
  await page.mouse.move(heldX, y, { steps: 12 })
  await expect.poll(() => thumbAt(page)).toBeCloseTo(0.68, 2)
  await expect(page.locator('[data-effort-readout]')).toHaveText('XHigh')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Extra high')

  // Far past the end the thumb gives a little and stays in the control.
  const [pastX] = await trackPoint(page, 1.4)
  await page.mouse.move(pastX, y, { steps: 6 })
  await expect.poll(() => thumbAt(page)).toBeGreaterThan(1.005)
  expect(await thumbAt(page)).toBeLessThan(1.04)

  const [backX] = await trackPoint(page, 0.12)
  await page.mouse.move(backX, y, { steps: 6 })
  await expect.poll(() => thumbAt(page)).toBeCloseTo(0.12, 2)
  const path = page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const carrier = document.querySelector<HTMLElement>('[data-effort-carrier]')!
        const seen: number[] = []
        const step = (): void => {
          seen.push(Number.parseFloat(/translate3d\((-?[\d.]+)%/.exec(carrier.style.transform)![1]))
          if (seen.length < 90) {
            requestAnimationFrame(step)
          } else {
            resolve(seen)
          }
        }
        step()
      })
  )
  await page.mouse.up()
  // The nearest stop to 12% is the first, at 0%: the thumb runs past it, gives, and comes back.
  const positions = await path
  expect(Math.min(...positions)).toBeLessThan(-0.3)
  expect(positions.at(-1)).toBe(0)
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Low')
})

test('springs past the level a click picks', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openPicker(page)
  await page.waitForTimeout(400)
  const [x, y] = await trackPoint(page, 0.25)
  const path = page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const carrier = document.querySelector<HTMLElement>('[data-effort-carrier]')!
        const seen: number[] = []
        const step = (): void => {
          seen.push(Number.parseFloat(/translate3d\((-?[\d.]+)%/.exec(carrier.style.transform)![1]))
          if (seen.length < 120) {
            requestAnimationFrame(step)
          } else {
            resolve(seen)
          }
        }
        step()
      })
  )
  await page.mouse.click(x, y)
  const positions = await path
  expect(positions[0]).toBe(50)
  expect(Math.min(...positions)).toBeLessThan(23)
  expect(positions.at(-1)).toBe(25)
})

test('takes keys again after the pointer that held it is lost', async ({ page }) => {
  await openPicker(page)
  const [x, y] = await trackPoint(page, 0.98)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Max')
  const release = (): Promise<void> =>
    page.evaluate(() => document.querySelector('[data-effort-slider]')!.releasePointerCapture(1))
  // Capture is granted with the first event after the press, and only then is its loss an event.
  await page.mouse.move(x - 2, y)
  await release()
  await page.mouse.move(x - 4, y - 200)
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'High')
  await slider(page).press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Extra high')
  await page.mouse.up()
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Extra high')

  // Lost before it was granted: the slider hears nothing until the pointer goes up elsewhere.
  await page.mouse.move(x, y)
  await page.mouse.down()
  await release()
  await page.mouse.move(x, y - 200)
  await page.mouse.up()
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Extra high')
  await slider(page).press('ArrowLeft')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'High')
})

test('sets the level by click and by key', async ({ page }) => {
  await openPicker(page)
  await page.mouse.click(...(await trackPoint(page, 0.77)))
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Extra high')
  await expect(slider(page)).toBeFocused()
  for (const [key, level] of [
    ['ArrowRight', 'Max'],
    ['ArrowRight', 'Max'],
    ['ArrowLeft', 'Extra high'],
    ['Home', 'Low'],
    ['End', 'Max']
  ]) {
    await page.keyboard.press(key)
    await expect(slider(page), key).toHaveAttribute('aria-valuetext', level)
  }
  await expect(chip(page, 'Apply')).toBeEnabled()
})

test('jumps to a level at once with reduced motion', async ({ page }) => {
  await openPicker(page)
  await slider(page).focus()
  const drawn = await page.evaluate(() => {
    const track = document.querySelector<HTMLElement>('[data-effort-slider]')!
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    return new Promise<string>((resolve) =>
      requestAnimationFrame(() =>
        resolve(document.querySelector<HTMLElement>('[data-effort-carrier]')!.style.transform)
      )
    )
  })
  expect(drawn).toBe('translate3d(100%, 0px, 0px)')
})
