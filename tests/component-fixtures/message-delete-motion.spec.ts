import { expect, test, type Page } from '@playwright/test'

test.use({ reducedMotion: 'no-preference', viewport: { width: 1000, height: 860 } })

type Frame = {
  canvases: number
  ghosts: number
  bottoms: Record<string, number>
  names: Record<string, number>
}

const LAYER = '[data-transcript-exit-layer]'

async function openTranscript(page: Page, kind: 'direct' | 'group', messages: number) {
  test.setTimeout(90_000)
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  )
  await page.goto(
    `/fixtures.html?id=people/ConversationTranscriptMemoryBench:${kind}Bench&n=${messages}&chats=1`,
    { waitUntil: 'domcontentloaded', timeout: 60_000 }
  )
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 60_000
  })
  await expect(page.locator('[data-contact-message]').last()).toBeVisible()
  await expect(page.locator('[data-virtualized-transcript]')).toHaveCount(messages >= 150 ? 1 : 0)
  await page.waitForTimeout(600)
}

/** Ids of messages wholly in view, top to bottom, with their author. */
async function inView(page: Page): Promise<{ id: string; author: string; header: boolean }[]> {
  return page.evaluate(() => {
    const scroller = document.querySelector('[data-conversation-transcript-scroll]')!
    const view = scroller.getBoundingClientRect()
    return [...scroller.querySelectorAll<HTMLElement>('[data-contact-message]')]
      .filter((row) => {
        const rect = row.getBoundingClientRect()
        return rect.top >= view.top + 44 && rect.bottom <= view.bottom
      })
      .toSorted((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
      .map((row) => ({
        id: row.dataset.contactMessage!,
        author: `${row.dataset.nativeChatSenderKind}:${row.dataset.nativeChatSenderId}`,
        header: row.querySelector('[data-message-sender-header]') !== null
      }))
  })
}

async function scrollBack(page: Page, pixels: number): Promise<void> {
  await page.locator('[data-conversation-transcript-scroll]').hover()
  await page.mouse.wheel(0, -pixels)
  await page.waitForTimeout(500)
}

async function record(page: Page): Promise<void> {
  await page.evaluate(() => {
    const frames: Frame[] = []
    Reflect.set(window, '__deleteFrames', frames)
    const read = (): void => {
      const bottoms: Record<string, number> = {}
      const names: Record<string, number> = {}
      for (const row of document.querySelectorAll<HTMLElement>('[data-contact-message]')) {
        const id = row.dataset.contactMessage!
        const name = row.querySelector('[data-message-sender-header]')
        bottoms[id] = row.getBoundingClientRect().bottom
        if (name) {
          names[id] = name.getBoundingClientRect().top
        }
      }
      frames.push({
        canvases: document.querySelectorAll('[data-transcript-exit-layer] canvas').length,
        ghosts: document.querySelectorAll('[data-transcript-exit-layer] > *').length,
        bottoms,
        names
      })
      if (Reflect.get(window, '__deleteFrames') === frames) {
        requestAnimationFrame(read)
      }
    }
    requestAnimationFrame(read)
  })
}

async function finish(page: Page): Promise<Frame[]> {
  await page.waitForTimeout(700)
  return page.evaluate(() => {
    const frames: Frame[] = Reflect.get(window, '__deleteFrames')
    Reflect.deleteProperty(window, '__deleteFrames')
    return frames
  })
}

async function openMenu(page: Page, id: string): Promise<void> {
  await page
    .locator(`[data-contact-message="${id}"] [data-message-bubble-wrapper]`)
    .click({ button: 'right' })
  await expect(page.locator('[data-message-menu-delete]')).toBeVisible()
}

async function deleteMessage(page: Page, id: string): Promise<void> {
  await openMenu(page, id)
  await page.locator('[data-message-menu-delete]').click()
}

/** Rows start from where they were drawn, never overshoot, and end at their place. */
function assertGlides(frames: Frame[], change: number, minimumRows = 1): void {
  expect(change).toBeGreaterThan(0)
  const before = frames[change - 1]!
  const first = frames[change]!
  const last = frames.at(-1)!
  let moved = 0
  for (const [id, end] of Object.entries(last.bottoms)) {
    const from = before.bottoms[id]
    const visible = [from ?? -1, end].some((bottom) => bottom > 60 && bottom < 800)
    if (from === undefined || !visible || Math.abs(from - end) < 2) {
      continue
    }
    moved += 1
    // Nothing travels in the frame that changes the transcript.
    expect(Math.abs(first.bottoms[id]! - from)).toBeLessThan(Math.abs(from - end) * 0.3 + 1)
    const path = frames.slice(change).map((frame) => frame.bottoms[id]!)
    const direction = Math.sign(end - from)
    for (let index = 1; index < path.length; index += 1) {
      expect((path[index]! - path[index - 1]!) * direction).toBeGreaterThan(-1.5)
      expect((end - path[index]!) * direction).toBeGreaterThan(-1.5)
    }
  }
  expect(moved).toBeGreaterThanOrEqual(minimumRows)
}

const leftAt = (frames: Frame[], id: string): number =>
  frames.findIndex((frame) => !(id in frame.bottoms))

async function expectAtRest(page: Page): Promise<void> {
  await expect(page.locator(LAYER)).toHaveCount(0)
  await expect(page.locator('[data-native-chat-transcript-column] canvas')).toHaveCount(0)
  expect(
    await page.evaluate(() => {
      const column = document.querySelector<HTMLElement>('[data-native-chat-transcript-column]')!
      return {
        animations: document
          .getAnimations()
          .filter(
            (animation) =>
              animation.effect instanceof KeyframeEffect &&
              animation.effect.getKeyframes().some((frame) => 'translate' in frame)
          ).length,
        style: column.style.cssText
      }
    })
  ).toEqual({ animations: 0, style: '' })
}

for (const kind of ['direct', 'group'] as const) {
  for (const messages of [60, 200]) {
    test(`${kind} chat with ${messages} messages closes the gap of a deleted message`, async ({
      page
    }) => {
      await openTranscript(page, kind, messages)
      const rows = await inView(page)
      const target = rows[Math.floor(rows.length / 2)]!
      await openMenu(page, target.id)
      await record(page)
      await page.locator('[data-message-menu-delete]').click()
      const frames = await finish(page)
      assertGlides(frames, leftAt(frames, target.id))
      expect(Math.max(...frames.map((frame) => frame.canvases))).toBe(1)
      await expectAtRest(page)
    })
  }

  test(`${kind} chat closes the gap while reading history in a windowed transcript`, async ({
    page
  }) => {
    await openTranscript(page, kind, 200)
    const scroller = page.locator('[data-conversation-transcript-scroll]')
    await scrollBack(page, 2400)
    const rows = await inView(page)
    const target = rows[0]!
    const top = await scroller.evaluate((element) => element.scrollTop)
    await openMenu(page, target.id)
    await record(page)
    await page.locator('[data-message-menu-delete]').click()
    const frames = await finish(page)
    assertGlides(frames, leftAt(frames, target.id))
    expect(Math.abs((await scroller.evaluate((element) => element.scrollTop)) - top)).toBeLessThan(
      2
    )
    await expectAtRest(page)
  })
}

test('two quick deletions add up without a jump', async ({ page }) => {
  await openTranscript(page, 'direct', 200)
  await scrollBack(page, 2400)
  const rows = await inView(page)
  const [first, second] = [rows.at(-3)!, rows.at(-2)!]
  await page.evaluate(() => {
    const css = document.createElement('style')
    // Lets the second menu open while the first message is still leaving.
    css.textContent = '[data-slot*="dropdown-menu"]{animation:none!important}'
    document.head.append(css)
  })
  await openMenu(page, first.id)
  await record(page)
  await page.locator('[data-message-menu-delete]').click()
  await deleteMessage(page, second.id)
  const frames = await finish(page)
  assertGlides(frames, leftAt(frames, second.id))
  await expectAtRest(page)
})

test('the next message takes over the name of a deleted first message', async ({ page }) => {
  await openTranscript(page, 'direct', 60)
  await scrollBack(page, 300)
  // Message 53 starts a run of bot replies.
  await page
    .locator('[data-contact-message$="000000000035"]')
    .evaluate((row) => row.scrollIntoView({ block: 'start' }))
  await scrollBack(page, 80)
  const rows = await inView(page)
  const index = rows.findIndex(
    (row, at) => row.header && rows[at + 1]?.author === row.author && !rows[at + 1]!.header
  )
  expect(index).toBeGreaterThanOrEqual(0)
  const [first, next] = [rows[index]!, rows[index + 1]!]
  const header = (id: string) =>
    page.locator(`[data-contact-message="${id}"] [data-message-sender-header]`)
  await expect(header(next.id)).toHaveCount(0)
  await openMenu(page, first.id)
  await record(page)
  await page.locator('[data-message-menu-delete]').click()
  const frames = await finish(page)
  const left = leftAt(frames, first.id)
  assertGlides(frames, left)
  // The name starts from where the deleted message showed it.
  expect(Math.abs(frames[left]!.names[next.id]! - frames[left - 1]!.names[first.id]!)).toBeLessThan(
    2
  )
  await expect(header(next.id)).toBeVisible()
  await expectAtRest(page)
})

test('a message the server keeps glides back into place', async ({ page }) => {
  await openTranscript(page, 'direct', 60)
  const rows = await inView(page)
  const own = await page
    .locator('[data-message-author="me"]')
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-contact-message') ?? '')
    )
  const target = rows.findLast((row) => own.includes(row.id))!
  await page.evaluate(() => {
    Reflect.set(
      Reflect.get(Reflect.get(window, 'api'), 'chat'),
      'deleteMessage',
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ ok: false, error: { kind: 'unreachable' } }), 600)
        })
    )
  })
  const row = page.locator(`[data-contact-message="${target.id}"]`)
  const before = await row.boundingBox()
  await openMenu(page, target.id)
  await record(page)
  await page.locator('[data-message-menu-delete]').click()
  await expect(row).toHaveCount(0, { timeout: 400 })
  await expect(row).toHaveCount(1)
  const frames = await finish(page)
  const left = leftAt(frames, target.id)
  const back = frames.findIndex((frame, index) => index > left && target.id in frame.bottoms)
  assertGlides(frames.slice(0, back), left)
  assertGlides(frames, back)
  expect(await row.boundingBox()).toEqual(before)
  await expectAtRest(page)
})

test.describe('short messages sent in a row', () => {
  const [FIRST, SECOND, THIRD, LAST] = ['morning', 'quick one', 'is the build green', 'on main']
  const burst = (page: Page) => page.locator('[data-message-burst]').last()
  const hide = (page: Page, ...bodies: string[]): Promise<void> =>
    page.evaluate((detail) => {
      window.dispatchEvent(new CustomEvent('fixture-burst-hide', { detail }))
    }, bodies)

  async function openBurst(page: Page, open: boolean): Promise<void> {
    await page.goto('/fixtures.html?id=people/burst/MessageBurst:messageBurst', {
      waitUntil: 'domcontentloaded',
      timeout: 60_000
    })
    await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
      timeout: 60_000
    })
    if (open) {
      await burst(page).locator('[data-burst-badge]').click()
      await expect(burst(page).locator('[data-message-bubble-wrapper]')).toHaveCount(4)
      await expect(page.locator('[data-burst-layers]')).toHaveCount(0)
      await page.waitForTimeout(200)
    }
  }

  const idOf = async (page: Page, body: string): Promise<string> =>
    (await burst(page)
      .locator('[data-contact-message]', { hasText: body })
      .getAttribute('data-contact-message')) ?? ''

  /** How far the count is from the middle of the bubble it belongs to. */
  const badgeDrift = (page: Page): Promise<number> =>
    burst(page).evaluate((root) => {
      const middle = (selector: string): number => {
        const { top, height } = root.querySelector(selector)!.getBoundingClientRect()
        return top + height / 2
      }
      return Math.abs(middle('[data-burst-badge]') - middle('[data-chat-bubble]'))
    })

  for (const body of [FIRST, SECOND, LAST]) {
    test(`an open burst closes the gap of "${body}" and stays open`, async ({ page }) => {
      await openBurst(page, true)
      const id = await idOf(page, body!)
      await record(page)
      await hide(page, body!)
      await page.waitForTimeout(90)
      expect(await badgeDrift(page)).toBeLessThan(2)
      const frames = await finish(page)
      const left = leftAt(frames, id)
      assertGlides(frames, left)
      expect(Math.max(...frames.map((frame) => frame.canvases))).toBe(1)
      await expect(burst(page)).toHaveAttribute('data-burst-folded', 'false')
      await expect(burst(page).locator('[data-message-bubble-wrapper]')).toHaveCount(3)
      expect(await badgeDrift(page)).toBeLessThan(1)
      await expectAtRest(page)

      await record(page)
      await hide(page)
      const back = await finish(page)
      assertGlides(
        back,
        back.findIndex((frame) => id in frame.bottoms)
      )
      await expect(burst(page).locator('[data-message-bubble-wrapper]')).toHaveCount(4)
      await expect(burst(page)).toHaveAttribute('data-burst-folded', 'false')
      expect(await badgeDrift(page)).toBeLessThan(1)
      await expectAtRest(page)
    })
  }

  test('a folded burst stays one bubble without a deleted message', async ({ page }) => {
    await openBurst(page, false)
    const before = await burst(page).boundingBox()
    await hide(page, FIRST!)
    await page.waitForTimeout(700)
    await expect(burst(page)).toHaveAttribute('data-burst-folded', 'true')
    await expect(burst(page).locator('[data-burst-badge]')).toHaveText('3')
    await expect(burst(page).locator('[data-burst-part]')).toHaveText([SECOND!, THIRD!, LAST!])
    expect((await burst(page).boundingBox())!.y).toBeCloseTo(before!.y, 0)
    await expectAtRest(page)
  })

  test('a folded burst opens once two messages are left, and folds again with the third', async ({
    page
  }) => {
    await openBurst(page, false)
    await hide(page, LAST!)
    await page.waitForTimeout(700)
    await hide(page, LAST!, THIRD!)
    await page.waitForTimeout(1000)
    await expect(burst(page).locator('[data-message-bubble-wrapper]')).toHaveCount(2)
    await expect(page.locator('[data-burst-layers]')).toHaveCount(0)
    await expectAtRest(page)
    await hide(page, LAST!)
    await page.waitForTimeout(1000)
    await expect(burst(page).locator('[data-burst-part]')).toHaveText([FIRST!, SECOND!, THIRD!])
    await expect(page.locator('[data-burst-layers]')).toHaveCount(0)
    await expectAtRest(page)
  })

  test('a whole burst leaves and the messages above close the gap', async ({ page }) => {
    await openBurst(page, false)
    await record(page)
    const id = await idOf(page, FIRST!)
    await hide(page, FIRST!, SECOND!, THIRD!, LAST!)
    const frames = await finish(page)
    assertGlides(frames, leftAt(frames, id))
    expect(Math.max(...frames.map((frame) => frame.ghosts))).toBe(1)
    await expectAtRest(page)
  })
})

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })
  test('the message fades in place and the gap then closes at once', async ({ page }) => {
    await openTranscript(page, 'direct', 200)
    const rows = await inView(page)
    const target = rows[Math.floor(rows.length / 2)]!
    await openMenu(page, target.id)
    await record(page)
    await page.locator('[data-message-menu-delete]').click()
    const frames = await finish(page)
    expect(Math.max(...frames.map((frame) => frame.canvases))).toBe(0)
    expect(Math.max(...frames.map((frame) => frame.ghosts))).toBe(1)
    // Each row is only ever drawn at its old or its new place.
    for (const [id, end] of Object.entries(frames.at(-1)!.bottoms)) {
      const from = frames[0]!.bottoms[id]
      for (const frame of frames) {
        const at = frame.bottoms[id]
        if (from !== undefined && at !== undefined) {
          expect(Math.min(Math.abs(at - from), Math.abs(at - end))).toBeLessThan(1.5)
        }
      }
    }
    await expectAtRest(page)
  })
})
