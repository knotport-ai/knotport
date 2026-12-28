import { expect, test, type Page } from '@playwright/test'
import { PNG } from 'pngjs'

// The motion itself is under test, so this file alone opts out of reduced motion.
test.use({ reducedMotion: 'no-preference', viewport: { width: 1300, height: 760 } })
test.setTimeout(120_000)

const PEOPLE = 'people/ConversationScrollFollow:direct'
const STATUS = '[data-contact-chat-presence]'
const ACTIONS = '[data-floating-chat-actions]'
/** A magenta theme image. */
const IMAGE = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Crect width='100%25' height='100%25' fill='%23f0f'/%3E%3C/svg%3E")`

/** A chat opened beside the second contact of the fixture. */
const CONTACT_TAB = {
  id: 'plan',
  originKind: 'people',
  accountId: 'acct_c7ac0007bc5341eb8a4fa2e4430b6aec',
  originId: `acct_benchpeer${'2'.padStart(20, '0')}`,
  conversationId: null,
  kind: 'agent-chat',
  title: 'A release plan with a title that is longer than the room a narrow window has for it',
  worktreeId: '',
  tabId: null,
  sessionId: null,
  agent: null,
  botId: null,
  botHostId: null,
  botName: null,
  source: 'handoff',
  inheritedContext: false,
  createdAt: 1,
  updatedAt: 1
}

type End = { gap: number; whole: boolean }

async function openChat(page: Page, id: string, theme = 'light'): Promise<void> {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  )
  await page.goto(`/fixtures.html?id=${id}&theme=${theme}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000
  })
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 60_000
  })
  if (id.startsWith('people/')) {
    await page.evaluate(() => Reflect.get(window, 'fixtureConversationScroll').select(1))
  }
}

/** Presses the sidebar's button and holds the motion at its first frame. */
async function holdFold(page: Page): Promise<void> {
  await page.evaluate(async () => {
    document.querySelector<HTMLElement>('.sidebar-toggle')!.click()
    const list = document.querySelector('[data-left-column-list]')!
    while (list.getAnimations().length === 0) {
      await new Promise(requestAnimationFrame)
    }
    const { easing } = list.getAnimations()[0]!.effect!.getTiming()
    const fold = document
      .getAnimations()
      .filter(({ effect }) => effect?.getTiming().easing === easing)
    for (const animation of fold) {
      animation.pause()
    }
    Object.assign(window, { fold })
  })
}

async function seekFold(page: Page, progress: number): Promise<void> {
  await page.evaluate((at) => {
    const fold: Animation[] = Reflect.get(window, 'fold')
    for (const animation of fold) {
      animation.currentTime = Number(animation.effect!.getTiming().duration) * at
    }
  }, progress)
}

async function endFold(page: Page): Promise<void> {
  await page.evaluate(() => {
    const fold: Animation[] = Reflect.get(window, 'fold')
    for (const animation of fold) {
      animation.finish()
    }
  })
  await expect(page.locator('[data-shell-card-cap]')).toBeHidden()
}

/** Where the card's left edge is drawn: a fold moves the cap, not the card. */
async function cardEdge(page: Page): Promise<number> {
  const cap = await page.locator('[data-shell-card-cap]').boundingBox()
  const card = await page.locator('[data-workspace-shell-content]').boundingBox()
  return (cap ?? card)!.x
}

/** How far a header's end is from its own side of the card, and whether both its edges are drawn. */
async function headerEnd(page: Page, selector: string, side: 'start' | 'end'): Promise<End> {
  const edge = await cardEdge(page)
  return page.locator(selector).evaluate(
    (element, { edge, side }) => {
      const box = element.getBoundingClientRect()
      const card = document.querySelector('[data-workspace-shell-content]')!.getBoundingClientRect()
      const isDrawn = (x: number): boolean =>
        element.contains(document.elementFromPoint(x, (box.top + box.bottom) / 2))
      return {
        gap: side === 'start' ? box.left - edge : card.right - box.right,
        whole: isDrawn(box.left + 2) && isDrawn(box.right - 2)
      }
    },
    { edge, side }
  )
}

for (const { name, id, ends } of [
  { name: 'contact', id: PEOPLE, ends: { start: STATUS, end: ACTIONS } },
  { name: 'group', id: 'people/ConversationScrollFollow:group', ends: { end: ACTIONS } },
  {
    name: 'bot',
    id: 'native-chat/ChatBottomLayout:choices',
    ends: { end: '[data-retained-pane-host] .pane-title-actions' }
  }
] satisfies { name: string; id: string; ends: { start?: string; end: string } }[]) {
  test(`a ${name} chat keeps its header whole and in place while the sidebar folds`, async ({
    page
  }) => {
    await openChat(page, id)
    const sides = (['start', 'end'] as const).flatMap((side) => {
      const selector = side in ends ? Reflect.get(ends, side) : undefined
      return typeof selector === 'string' ? [{ side, selector }] : []
    })
    const read = (): Promise<End[]> =>
      Promise.all(sides.map(({ side, selector }) => headerEnd(page, selector, side)))
    const rest = await read()
    expect(rest.every(({ whole }) => whole)).toBe(true)
    for (const direction of ['close', 'open']) {
      await holdFold(page)
      for (const progress of [0, 0.25, 0.5, 0.75, 0.999]) {
        await seekFold(page, progress)
        const frame = await read()
        frame.forEach(({ gap, whole }, index) => {
          const { side } = sides[index]!
          expect(whole, `${direction} ${progress} ${side}`).toBe(true)
          expect(Math.abs(gap - rest[index]!.gap), `${direction} ${progress} ${side}`).toBeLessThan(
            1
          )
        })
      }
      await endFold(page)
      expect(await read()).toEqual(
        rest.map(({ gap }) => ({ gap: expect.closeTo(gap, 0), whole: true }))
      )
    }
  })
}

for (const { name, width, tab, header } of [
  { name: 'the status of a contact', width: 700, header: '[data-contact-chat-header]' },
  {
    name: 'the long title of a chat beside it',
    width: 900,
    tab: CONTACT_TAB,
    header: '[data-conversation-associated-header]'
  }
]) {
  test(`${name} never runs under the buttons in a narrow window while the sidebar folds`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 760 })
    if (tab) {
      await page.addInitScript((seed) => {
        const key = `${seed.originKind}:${seed.accountId}:${seed.originId}`
        localStorage.setItem(
          'knotport:conversation-associated-tabs:v1',
          JSON.stringify({ [key]: [seed] })
        )
      }, tab)
    }
    await openChat(page, PEOPLE)
    if (tab) {
      await page.locator('[data-contact-chat-tab-strip]').getByText(tab.title).click()
    }
    /** How far the start of the row is drawn before its end begins. */
    const readGap = (): Promise<number> =>
      page.locator(header).evaluate((row) => {
        const start = row.querySelector('[data-pane-side="start"]')!
        const box = row.querySelector('[data-pane-side="end"]')!.getBoundingClientRect()
        const middle = (box.top + box.bottom) / 2
        const isDrawn = (x: number): boolean =>
          document.elementsFromPoint(x, middle).some((element) => start.contains(element))
        let right = Math.floor(box.right)
        while (right > box.left - 60 && !isDrawn(right)) {
          right -= 1
        }
        return box.left - right
      })
    // Beside the open list it is cut short, right before the buttons.
    const rest = await readGap()
    expect(rest).toBeGreaterThan(4)
    expect(rest).toBeLessThan(12)
    for (const direction of ['close', 'open']) {
      await holdFold(page)
      for (const progress of [0, 0.02, 0.1, 0.25, 0.5, 0.999]) {
        await seekFold(page, progress)
        expect(await readGap(), `${direction} ${progress}`).toBeGreaterThan(rest - 1.5)
      }
      await endFold(page)
    }
    expect(Math.abs((await readGap()) - rest)).toBeLessThan(1.5)
  })
}

test('find in chat stays beside its button when the keyboard folds and opens the sidebar', async ({
  page
}) => {
  await openChat(page, PEOPLE)
  const button = page.locator('[data-timeline-search]')
  const bar = page.locator('[data-native-chat-find-bar]')
  await button.press('Enter')
  await expect(bar).toBeVisible()
  const readGap = async (): Promise<number> => {
    const [from, to] = await Promise.all([bar.boundingBox(), button.boundingBox()])
    return to!.x - (from!.x + from!.width)
  }
  await bar.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished))
  )
  const rest = await readGap()
  const toggle = page.locator('.sidebar-toggle').first()
  for (const folded of [true, false]) {
    // A press of the pointer outside the bar would close it.
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-shell-card-cap]')).toBeVisible()
    await expect(page.locator('[data-shell-card-cap]')).toBeHidden()
    await expect(page.locator('[data-list-folded]')).toHaveCount(folded ? 1 : 0)
    // The bar eases to a new place, so a wrong one would show only after a moment.
    await page.waitForTimeout(300)
    await expect(bar).toBeVisible()
    expect(Math.abs((await readGap()) - rest), folded ? 'folded' : 'open').toBeLessThan(1)
  }
})

for (const theme of ['light', 'dark']) {
  test(`a theme image never shows through the ${theme} sidebar while it folds`, async ({
    page
  }) => {
    await openChat(page, PEOPLE, theme)
    // The fixture page paints a strip of its own behind the shell.
    await page.addStyleTag({ content: '.inline-block.bg-background { background: none }' })
    await page.evaluate((image) => {
      const root = document.documentElement
      root.dataset.themeBackground = ''
      root.style.setProperty('--knotport-theme-background-image', image)
      root.style.setProperty('--knotport-theme-background-opacity', '1')
    }, IMAGE)
    const imagePixels = async (left: number, right: number): Promise<number> => {
      const clip = { x: left, y: 0, width: right - left, height: 760 }
      const { data } = PNG.sync.read(await page.screenshot({ clip, scale: 'css' }))
      let count = 0
      for (let index = 0; index < data.length; index += 4) {
        if (data[index]! > 230 && data[index + 1]! < 40 && data[index + 2]! > 230) {
          count += 1
        }
      }
      return count
    }
    // The image does show where nothing covers it, around the card.
    expect(await imagePixels(0, 1300)).toBeGreaterThan(0)
    expect(await imagePixels(0, Math.floor(await cardEdge(page)))).toBe(0)
    for (const direction of ['close', 'open']) {
      await holdFold(page)
      for (const progress of [0.1, 0.4]) {
        await seekFold(page, progress)
        const edge = Math.floor(await cardEdge(page))
        expect(edge).toBeGreaterThan(60)
        expect(await imagePixels(0, edge), `${direction} ${progress}`).toBe(0)
      }
      await endFold(page)
    }
  })
}
