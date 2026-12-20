import { expect, test, type Page } from '@playwright/test'

const chat = '[data-native-chat-scroll]'
const activity = '[data-bot-item-focus-home] .overflow-y-auto:has([data-bot-item-activity-slot])'
const rows = '[data-native-chat-row-key],[data-bot-item-activity-slot],[data-contact-message]'

async function park(page: Page, selector: string, reading: boolean) {
  const box = page.locator(selector).first()
  await expect(box).toBeVisible()
  await box.evaluate(async (el) => {
    await document.fonts.ready
    await Promise.all(
      el
        .getAnimations({ subtree: true })
        .filter((a) => a.effect?.getTiming().iterations === 1)
        .map((a) => a.finished.catch(() => {}))
    )
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
  })
  await expect
    .poll(() => box.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(64)
  await expect
    .poll(() => box.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThan(2)
  if (reading) {
    await box.hover()
    await page.mouse.wheel(0, -64)
    await expect
      .poll(() => box.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
      .toBeGreaterThan(50)
  }
}

/** Observe a surviving message, including intermediate frames. Overscan can change
 * the absolute scroll offset without moving any text on the screen. */
async function stable(page: Page, selector: string, action: () => Promise<void>, tolerance = 1) {
  const box = page.locator(selector).first()
  const probe = await box.evaluateHandle((el, query) => {
    const bounds = el.getBoundingClientRect()
    const anchor = Array.from(el.querySelectorAll(query)).find((node) => {
      const r = node.getBoundingClientRect()
      return r.top > bounds.top + 24 && r.bottom < bounds.bottom && r.height > 12
    })
    if (!anchor) {
      throw new Error('Expected a visible message above the card')
    }
    const top = anchor.getBoundingClientRect().top
    let peak = 0
    let frame = 0
    const sample = () => {
      peak = Math.max(peak, Math.abs(anchor.getBoundingClientRect().top - top))
      frame = requestAnimationFrame(sample)
    }
    sample()
    return () => {
      cancelAnimationFrame(frame)
      return anchor.isConnected ? peak : Infinity
    }
  }, rows)
  await action()
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )
  expect(await probe.evaluate((stop) => stop())).toBeLessThanOrEqual(tolerance)
  await probe.dispose()
}

for (const theme of ['light', 'dark'] as const) {
  for (const reading of [false, true]) {
    test(`choice stability in ${theme} while ${reading ? 'reading history' : 'following'}`, async ({
      page
    }) => {
      test.setTimeout(240_000)
      await page.setViewportSize({ width: 1440, height: 920 })
      await page.emulateMedia({
        reducedMotion: theme === 'dark' ? 'reduce' : 'no-preference',
        colorScheme: theme
      })
      await page.route(/^(?!http:\/\/127\.0\.0\.1:)/, (route) => route.abort())
      async function load(flags: string, id = 'native-chat/ChatBottomLayout:choices') {
        await page.goto(`/fixtures.html?id=${id}&long&theme=${theme}&${flags}`, {
          waitUntil: 'domcontentloaded'
        })
        await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
          timeout: 60000
        })
      }
      const pick = (name: string) => page.getByText(name, { exact: true }).last().click()
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      for (const name of ['Accept and mark done', 'Request changes', 'Start now']) {
        await load(`choice&decision&history${name === 'Start now' ? '&ask' : ''}`)
        await park(page, chat, reading)
        await stable(page, chat, async () => {
          await button('Decision details').click()
          await expect(button('Decision details')).toHaveAttribute('aria-expanded', 'true')
          await button('Decision details').click()
          await page.locator('[data-bot-decision]').getByRole('button', { name: 'Review' }).click()
          await expect(page.getByText(name, { exact: true }).last()).toBeVisible()
          await park(page, activity, reading)
          await stable(page, activity, async () => {
            await pick(name)
            await expect(page.locator(activity)).toContainText('Answered')
          })
          await expect(page.locator('[data-bot-decision]')).toContainText('Your decision')
        })
      }
      await page.setViewportSize({ width: 1360, height: 760 })
      await load('choice')
      await park(page, chat, reading)
      await stable(
        page,
        chat,
        async () => {
          const composer = page.locator('[data-composer-field] [contenteditable=true]')
          const question = page.locator('.native-chat-question-card-surface')
          await expect(composer).toBeEditable()
          const comment = 'Please confirm the rollback owner first.'
          await composer.fill(comment)
          await button('Collapse').click()
          await expect(composer).toBeVisible()
          await expect(composer).toHaveText(comment)
          await page.locator('[data-native-chat-prompt-strip] button').click()
          await composer.press('Enter')
          await expect(page.locator('[data-native-chat-queue]')).toContainText(comment)
          await expect(composer).toHaveText('')
          await expect(question).toContainText('When should the rollout begin?')
          const boxes = await page
            .locator(
              '.native-chat-question-card-surface,[data-native-chat-queue] [aria-label="Queued messages"],[data-composer-field] .native-chat-composer-capsule'
            )
            .evaluateAll((nodes) =>
              nodes.map((node) => {
                const { left, right, top, bottom } = node.getBoundingClientRect()
                return { left, right, top, bottom }
              })
            )
          expect(boxes).toHaveLength(3)
          const [card, queue, field] = boxes
          expect(card!.top).toBeGreaterThan(0)
          expect(field!.bottom).toBeLessThanOrEqual(760)
          expect(card!.bottom).toBeLessThan(queue!.top)
          expect(queue!.bottom).toBeLessThan(field!.top)
          for (const box of boxes) {
            expect([box.left, box.right]).toEqual([field!.left, field!.right])
          }
          expect(await question.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
          await pick('Thursday morning')
          await pick('Desktop')
          await pick('Mobile')
          await composer.fill('2nd note')
          await expect(question.locator('[aria-pressed=true]')).toHaveCount(2)
          const other = page.getByPlaceholder('Other…')
          await other.fill(
            'Include the desktop and mobile builds.\nAdd a second review.\nCheck sign-in.\nCheck export.'
          )
          await other.clear()
          await pick('Next')
          await pick('10% of accounts')
          await expect(page.locator('[data-native-chat-question-card]')).toHaveCount(0)
          await expect(composer).toHaveText('2nd note')
          await expect(page.locator('[data-native-chat-queue]')).toContainText(comment)
        },
        0
      )
      await load('choice&skip')
      await park(page, chat, reading)
      await stable(
        page,
        chat,
        async () => {
          await pick('Skip')
          await expect(page.getByText('Desktop', { exact: true })).toBeVisible()
        },
        0
      )
      await page.setViewportSize({ width: 1440, height: 920 })
      for (const choice of ['Allow', 'Deny', 'Allow always']) {
        await load('choice&approval')
        await park(page, chat, reading)
        await stable(page, chat, async () => {
          await pick(choice)
          await expect(page.getByText('Deny', { exact: true })).toHaveCount(0)
        })
      }
      await load('queue', 'native-chat/ChatBottomLayout:botChat')
      await park(page, chat, reading)
      const toggle = page.locator('[data-native-chat-queue] button[aria-expanded]').first()
      await stable(page, chat, async () => {
        const initial = await toggle.getAttribute('aria-expanded')
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', String(initial !== 'true'))
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', String(initial))
      })
      await load('review', 'native-chat/ChatBottomLayout:botChat')
      await park(page, chat, reading)
      await stable(page, chat, async () => {
        await button('3 needs you Review').click()
        await expect(page.locator('[data-needs-you-row]')).toHaveCount(3)
        await page.evaluate(() => Reflect.get(window, 'setFixtureRequestCount')(2))
        await expect(page.locator('[data-needs-you-row]')).toHaveCount(2)
        await page.keyboard.press('Escape')
        await page.evaluate(() => Reflect.get(window, 'setFixtureRequestCount')(0))
        await expect(page.locator('[data-decision-needed-pill]')).toHaveCount(0)
      })
      for (const kind of ['direct', 'group']) {
        await load('', `people/ChatBottomLayout:${kind}`)
        const selector = '[data-conversation-transcript-scroll]'
        await park(page, selector, reading)
        await stable(page, selector, async () => {
          const field = page
            .locator('[data-composer-field] textarea,[data-composer-field] [contenteditable=true]')
            .last()
          await field.fill('First\nSecond\nThird\nFourth')
          await field.clear()
        })
      }
    })
  }
}
