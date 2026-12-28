import { expect, type Page } from '@playwright/test'
import type { NativeChatMessage } from '../../src/shared/native-chat/native-chat-types'

/** `html` as the page reads it, `raw` as it was written: a browser wraps what a page itself writes. */
type Clipboard = { text: string; html: string; raw: string }
type Message = Pick<NativeChatMessage, 'role' | 'blocks'>
/**
 * `working` while the last reply still arrives, `workedSeconds` once the first turn ended;
 * `copyOnSelect` is the reader's own setting.
 */
type Scene = { working?: boolean; workedSeconds?: number; copyOnSelect?: boolean }

export const say = (text: string, role: Message['role'] = 'assistant'): Message => ({
  role,
  blocks: [{ type: 'text', text }]
})

const FIXTURE = '/fixtures.html?id=native-chat/ChatCopy:chatCopy'

/** A chat drawn by the app's own components, driven and copied from as a reader does. */
export class ChatCopyPage {
  constructor(readonly page: Page) {}

  async open(theme: 'light' | 'dark' = 'dark'): Promise<void> {
    const { page } = this
    await page.setViewportSize({ width: 1000, height: 1120 })
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.route(/^(?!http:\/\/127\.0\.0\.1:)/, (route) => route.abort())
    await page.goto(`${FIXTURE}&theme=${theme}`, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
      timeout: 60_000
    })
    await page.evaluate(() => {
      document.addEventListener(
        'paste',
        (event) => {
          const raw = event.clipboardData?.getData('text/html') ?? ''
          Reflect.set(window, 'pasted', {
            text: event.clipboardData?.getData('text/plain'),
            html: new DOMParser().parseFromString(raw, 'text/html').body.innerHTML,
            raw
          })
          event.preventDefault()
          event.stopImmediatePropagation()
        },
        true
      )
      // The last stop of a copy: whether anything took it from the browser.
      window.addEventListener('copy', (event) => {
        Reflect.set(window, 'copyTaken', event.defaultPrevented)
      })
    })
  }

  async show(messages: Message[], options: Scene = {}): Promise<void> {
    await this.page.evaluate((scene) => Reflect.get(window, 'setChatCopyScene')(scene), {
      messages,
      ...options
    })
    await this.settle()
  }

  async settle(): Promise<void> {
    await this.page.evaluate(async () => {
      await document.fonts.ready
      for (let frame = 0; frame < 3; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
    })
  }

  /** Where the words are drawn: the middle of the line at the given end of them. */
  async pointAt(words: string, edge: 'start' | 'end', nth = 0): Promise<{ x: number; y: number }> {
    return this.page.evaluate(
      ({ words, edge, nth }) => {
        const root = document.querySelector('[data-native-chat-scroll]')!
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        let seen = 0
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node instanceof Text ? node.data.indexOf(words) : -1
          if (at === -1 || seen++ < nth) {
            continue
          }
          const range = document.createRange()
          const index = edge === 'start' ? at : at + words.length - 1
          range.setStart(node, index)
          range.setEnd(node, index + 1)
          const box = range.getClientRects()[0]!
          return {
            x: edge === 'start' ? box.left + 0.5 : box.right - 0.5,
            y: box.top + box.height / 2
          }
        }
        throw new Error(`Expected the chat to show "${words}"`)
      },
      { words, edge, nth }
    )
  }

  async drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    const { mouse } = this.page
    // Pressing on words that are still selected would drag them away instead.
    await this.page.evaluate(() => getSelection()!.removeAllRanges())
    await mouse.move(from.x, from.y)
    await mouse.down()
    await mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 })
    await mouse.move(to.x, to.y, { steps: 6 })
    await mouse.up()
  }

  async dragWords(from: string, to = from): Promise<void> {
    await this.drag(await this.pointAt(from, 'start'), await this.pointAt(to, 'end'))
  }

  /** Right-clicks the words. A menu ignores a press that comes right as it opens. */
  async openMenu(words: string): Promise<void> {
    const { page } = this
    const { x, y } = await this.pointAt(words, 'start')
    await page.mouse.click(x + 4, y, { button: 'right' })
    await expect(page.getByRole('menu')).toBeVisible()
    await page.waitForTimeout(150)
  }

  async pick(name: string | RegExp): Promise<void> {
    await this.page.getByRole('menuitem', { name }).click()
    await expect(this.page.getByRole('menu')).toHaveCount(0)
  }

  /** What the browser itself would copy as words. */
  nativeText(): Promise<string> {
    return this.page.evaluate(() => String(getSelection()))
  }

  async selectInside(selector: string): Promise<void> {
    await this.page
      .locator(selector)
      .first()
      .evaluate((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const selection = getSelection()!
        selection.removeAllRanges()
        selection.addRange(range)
      })
  }

  /** Copies with the keyboard and pastes elsewhere, so both formats come from the real clipboard. */
  async copy(): Promise<Clipboard & { taken: boolean }> {
    await this.page.evaluate(() => Reflect.deleteProperty(window, 'copyTaken'))
    await this.page.keyboard.press('ControlOrMeta+c')
    const taken = await this.page.evaluate(() => Reflect.get(window, 'copyTaken') === true)
    return { ...(await this.pasted()), taken }
  }

  async pasted(): Promise<Clipboard> {
    const { page } = this
    const selected = await page.evaluateHandle(() => {
      const selection = getSelection()!
      const range = selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null
      const focused = document.activeElement
      return { range, focused }
    })
    await page.getByLabel('Plain paste target').focus()
    await page.evaluate(() => Reflect.deleteProperty(window, 'pasted'))
    await page.keyboard.press('ControlOrMeta+v')
    const clipboard: Clipboard = await page.evaluate(() => Reflect.get(window, 'pasted'))
    await selected.evaluate(({ range, focused }) => {
      if (focused instanceof HTMLElement) {
        focused.focus({ preventScroll: true })
      }
      if (range) {
        getSelection()!.removeAllRanges()
        getSelection()!.addRange(range)
      }
    })
    await selected.dispose()
    return clipboard
  }
}

export function count(html: string, tag: string): number {
  return [...html.matchAll(new RegExp(`<${tag}(?=[ >])`, 'g'))].length
}

/** Nothing of the app may travel along: no look, no hook, no address of its own. */
export function expectClean(html: string): void {
  expect(html).not.toMatch(/\s(?:style|class|id|on\w+|data-[\w-]+)=/i)
  expect(html).not.toMatch(/<(?:div|svg|button|input|script|style|meta)\b/i)
  expect(html).not.toMatch(/background|file:|blob:|data:|127\.0\.0\.1/i)
}
