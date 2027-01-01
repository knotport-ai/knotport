// The People list while Knotport can't be reached before it has loaded: the line says so once, with one
// Try again under it that starts where the line's words do, and nothing moves as it reads, is refused,
// gives way to the people or reconnects.
import { expect, test, type Page } from '@playwright/test'
import { openDesktop } from './click-geometry'

const FIXTURE = 'people/PeopleOffline:sidebar'
const LANGUAGES = ['en', 'zh', 'zh-Hant', 'ko', 'ja', 'es', 'fr', 'pt', 'ru', 'tr', 'de'] as const
/** The sidebar's narrowest, default and widest. */
const WIDTHS = [220, 280, 500] as const
const EPSILON = 0.5
/** The People list's Try again, known by the shared retry icon it turns (or the hourglass that stands in). */
const RETRY =
  '[data-bot-sidebar-list="people"] button:has(svg.lucide-rotate-cw, svg.lucide-hourglass)'

type Box = { x: number; y: number; width: number; height: number }
type Shape = {
  line: Box | null
  /** Where the line's words start, after its icon. */
  wordsLeft: number | null
  retry: Box | null
  retryIcon: Box | null
  busy: boolean
  buttons: number
  statuses: (string | null)[]
  loadingRows: number
  firstRow: Box | null
}
type Step = 'loading' | 'unreachable' | 'people' | 'reconnected'
type Frame = { at: string; shape: Shape }

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- Window needs declaration merging.
  interface Window {
    /** Set by the PeopleOffline fixture. */
    __peopleOffline?: {
      show: (step: Step) => void
      reads: () => number
      answer: () => void
      refuse: () => void
      setWidth: (width: number) => void
      setLanguage: (language: string) => Promise<void>
    }
    __readPeopleShape?: () => Shape
    __peopleFrames?: Frame[]
    __peoplePhase?: string
  }
}

function readShape(): Shape {
  const list = document.querySelector('[data-bot-sidebar-list="people"]')
  if (!list) {
    throw new Error('No People list')
  }
  const box = (element: Element | null | undefined): Box | null => {
    if (!element) {
      return null
    }
    const { x, y, width, height } = element.getBoundingClientRect()
    return width || height ? { x, y, width, height } : null
  }
  const line = list.querySelector('[data-people-unreachable]')
  const words = line ? [...line.childNodes].find((node) => node.nodeType === Node.TEXT_NODE) : null
  let wordsLeft: number | null = null
  if (words) {
    const range = document.createRange()
    range.setStart(words, 0)
    range.setEnd(words, 1)
    wordsLeft = range.getBoundingClientRect().left
  }
  const retry = list.querySelector('button:has(svg.lucide-rotate-cw, svg.lucide-hourglass)')
  const icons = retry ? [...retry.querySelectorAll('svg')] : []
  return {
    line: box(line),
    wordsLeft,
    retry: box(retry),
    retryIcon: icons.map(box).find((each) => each !== null) ?? null,
    busy: retry?.getAttribute('aria-busy') === 'true',
    buttons: list.querySelectorAll('button').length,
    statuses: [...list.querySelectorAll('[role="status"]')].map((status) => status.textContent),
    loadingRows: list.querySelectorAll('[aria-busy="true"][role="status"] .rounded-lg').length,
    firstRow: box(list.querySelector('[data-person-row]'))
  }
}

const shape = (page: Page): Promise<Shape> => page.evaluate(readShape)
const show = (page: Page, step: Step) =>
  page.evaluate((next) => window.__peopleOffline!.show(next), step)
const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  )

const same = (a: Box | null, b: Box | null): boolean =>
  a !== null &&
  b !== null &&
  Math.abs(a.x - b.x) <= EPSILON &&
  Math.abs(a.y - b.y) <= EPSILON &&
  Math.abs(a.width - b.width) <= EPSILON &&
  Math.abs(a.height - b.height) <= EPSILON

/** What is wrong with the unreachable state, in words; empty when it holds. */
function unreachableProblems(state: Shape, line: string): string[] {
  const problems: string[] = []
  if (!state.line || !state.retry || !state.retryIcon || state.wordsLeft === null) {
    return [`missing the line or its Try again: ${JSON.stringify(state)}`]
  }
  if (JSON.stringify(state.statuses) !== JSON.stringify([line])) {
    problems.push(`announces ${JSON.stringify(state.statuses)}, not the line alone`)
  }
  if (state.buttons !== 1) {
    problems.push(`${state.buttons} buttons in the list`)
  }
  if (Math.abs(state.retryIcon.x - state.wordsLeft) > EPSILON) {
    problems.push(
      `Try again starts at ${state.retryIcon.x}, the line's words at ${state.wordsLeft}`
    )
  }
  const lineBottom = state.line.y + state.line.height
  if (Math.abs(state.retry.y - lineBottom) > EPSILON) {
    problems.push(`Try again at ${state.retry.y}, not right under the line at ${lineBottom}`)
  }
  if (state.retry.x + state.retry.width > state.line.x + state.line.width + EPSILON) {
    problems.push('Try again runs past the list')
  }
  return problems
}

test('says the outage once, with Try again under the line, in every language from the narrowest sidebar to the widest', async ({
  page
}) => {
  test.setTimeout(240_000)
  await openDesktop(page, FIXTURE, 'light')
  const problems: string[] = []
  for (const language of LANGUAGES) {
    await page.evaluate((next) => window.__peopleOffline!.setLanguage(next), language)
    for (const width of WIDTHS) {
      const at = `${language} at ${width}px`
      await page.evaluate((next) => window.__peopleOffline!.setWidth(next), width)
      await show(page, 'loading')
      await settle(page)
      const loading = await shape(page)
      await show(page, 'unreachable')
      await settle(page)
      const idle = await shape(page)
      if (loading.loadingRows !== 6 || loading.line || idle.loadingRows !== 0) {
        problems.push(`${at}: loading rows ${loading.loadingRows}, then ${idle.loadingRows}`)
      }
      const line = await page.locator('[data-people-unreachable]').innerText()
      problems.push(...unreachableProblems(idle, line).map((problem) => `${at}: ${problem}`))

      const reads = await page.evaluate(() => window.__peopleOffline!.reads())
      await page.locator(RETRY).click()
      await settle(page)
      const busy = await shape(page)
      if (!busy.busy || !same(busy.retry, idle.retry) || !same(busy.line, idle.line)) {
        problems.push(`${at}: busy moved or did not show: ${JSON.stringify([idle, busy])}`)
      }
      if ((await page.evaluate(() => window.__peopleOffline!.reads())) !== reads + 1) {
        problems.push(`${at}: Try again did not read once`)
      }

      await page.evaluate(() => window.__peopleOffline!.refuse())
      await settle(page)
      const refused = await shape(page)
      problems.push(
        ...unreachableProblems(refused, line).map((problem) => `${at}, refused: ${problem}`)
      )
      if (refused.busy || !same(refused.retry, idle.retry) || !same(refused.line, idle.line)) {
        problems.push(`${at}: the refusal moved something: ${JSON.stringify([idle, refused])}`)
      }

      await show(page, 'people')
      await settle(page)
      const people = await shape(page)
      if (!people.line || !people.firstRow || people.retry || people.statuses.length) {
        problems.push(`${at}: people arriving: ${JSON.stringify(people)}`)
      } else if (
        Math.abs(people.line.y - idle.line!.y) > EPSILON ||
        Math.abs(people.firstRow.y - (people.line.y + people.line.height)) > EPSILON
      ) {
        problems.push(
          `${at}: the first person is not right under the line: ${JSON.stringify(people)}`
        )
      }
      await show(page, 'reconnected')
      await settle(page)
    }
  }
  expect(problems).toEqual([])
})

test('Try again is reached by Tab, shows its focus ring, and reads with the hourglass under reduced motion', async ({
  page
}) => {
  await openDesktop(page, FIXTURE, 'light')
  await show(page, 'unreachable')
  const retry = page.locator(RETRY)
  await expect(retry).toHaveCount(1)
  for (let presses = 0; presses < 20; presses += 1) {
    if (await retry.evaluate((button) => button === document.activeElement)) {
      break
    }
    await page.keyboard.press('Tab')
  }
  await expect(retry).toBeFocused()
  const ring = await retry.evaluate((button) => getComputedStyle(button).boxShadow)
  expect(ring).toMatch(/0px 0px 0px 3px/)
  await page.keyboard.press('Enter')
  await expect(retry).toHaveAttribute('aria-busy', 'true')
  const shown = await retry.evaluate((button) =>
    [...button.querySelectorAll('svg')]
      .filter((icon) => icon.getBoundingClientRect().width > 0)
      .map((icon) => icon.getAttribute('class'))
  )
  expect(shown).toHaveLength(1)
  expect(shown[0]).toContain('hourglass')
})

test('moves nothing as it reads, is refused, gives way to the people and reconnects, with motion allowed', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openDesktop(page, FIXTURE, 'light')
  await settle(page)
  await page.evaluate(`window.__readPeopleShape = ${readShape.toString()}`)
  await page.evaluate(() => {
    const frames: Frame[] = []
    window.__peopleFrames = frames
    window.__peoplePhase = 'loading'
    const tick = (): void => {
      frames.push({ at: window.__peoplePhase ?? '', shape: window.__readPeopleShape!() })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const phase = async (name: string, run: () => Promise<unknown>) => {
    await page.evaluate((next) => (window.__peoplePhase = next), name)
    await run()
    await page.waitForTimeout(600)
  }
  await phase('unreachable', () => show(page, 'unreachable'))
  await phase('busy', () => page.locator(RETRY).click())
  await phase('refused', () => page.evaluate(() => window.__peopleOffline!.refuse()))
  await phase('people', () => show(page, 'people'))
  await phase('reconnected', () => show(page, 'reconnected'))
  const frames = await page.evaluate(() => window.__peopleFrames ?? [])
  const during = (...phases: string[]) => frames.filter((frame) => phases.includes(frame.at))
  // From the first frame it shows, Try again stays put while it reads and after it is refused.
  const offlineFrames = during('unreachable', 'busy', 'refused')
  const offline = offlineFrames.slice(offlineFrames.findIndex((frame) => frame.shape.retry))
  const first = offline[0]?.shape
  expect(first?.retry).toBeTruthy()
  expect(offline.filter((frame) => !same(frame.shape.retry, first!.retry))).toEqual([])
  expect(offline.filter((frame) => !same(frame.shape.line, first!.line))).toEqual([])
  expect(during('busy').some((frame) => frame.shape.busy)).toBe(true)
  // The people take its place under the line, which is already open, and hold still.
  const peopleFrames = during('people')
  const people = peopleFrames.slice(peopleFrames.findIndex((frame) => frame.shape.firstRow))
  expect(people.length).toBeGreaterThan(0)
  const firstRow = people[0]!.shape.firstRow
  const lineBottom = people[0]!.shape.line!.y + people[0]!.shape.line!.height
  expect(Math.abs(firstRow!.y - lineBottom)).toBeLessThanOrEqual(EPSILON)
  expect(people.filter((frame) => !same(frame.shape.firstRow, firstRow))).toEqual([])
  expect(people.filter((frame) => frame.shape.line?.y !== first!.line!.y)).toEqual([])
  // Reconnecting shuts the line's slot as it always has, and the people end at the top of the list.
  const settled = frames.at(-1)!.shape
  expect(settled.line).toBeNull()
  expect(Math.abs(settled.firstRow!.y - first!.line!.y)).toBeLessThanOrEqual(EPSILON)
})
