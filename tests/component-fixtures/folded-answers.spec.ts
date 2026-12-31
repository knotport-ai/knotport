// Where a reader is left when an answer opens the folded updates its request sits in.
import { expect, test, type Page } from '@playwright/test'
import { openDesktop } from './click-geometry'

const FIXTURE = 'native-chat/NativeChatFoldedAnswers'
const TOGGLE = '[data-native-chat-bot-fold-toggle]'

function answer(page: Page, request: number, text = 'The reply.\n\nIts second paragraph.') {
  return page.evaluate(
    (detail) => {
      window.dispatchEvent(new CustomEvent('fixture-answer', { detail }))
    },
    { request, text }
  )
}

/** A request's row within the chat's view. */
function place(page: Page, request: number) {
  return page.evaluate((id) => {
    const root = document.querySelector('[data-native-chat-scroll]')!
    const view = root.getBoundingClientRect()
    const row = document.querySelector(`[data-native-chat-bot-fold-member="${id}"]`)
    const box = row?.getBoundingClientRect()
    return box
      ? {
          top: box.top - view.top,
          bottom: box.bottom - view.top,
          view: root.clientHeight,
          text: row?.textContent ?? ''
        }
      : null
  }, `request-${request}`)
}

async function expectInView(page: Page, request: number, text = 'Its second paragraph.') {
  await expect(async () => {
    const row = await place(page, request)
    expect(row?.text).toContain(text)
    expect(row?.top).toBeGreaterThanOrEqual(0)
    expect(row?.bottom).toBeLessThanOrEqual(row?.view ?? 0)
  }).toPass({ timeout: 15_000 })
}

const atEnd = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('[data-native-chat-scroll]')!
    return root.scrollHeight - root.clientHeight - root.scrollTop < 2
  })

for (const request of [0, 50, 99]) {
  test(`a chat at its end goes to the answer to request ${request} of 100`, async ({ page }) => {
    await openDesktop(page, `${FIXTURE}:longRunAtEnd`)
    await expect(page.locator(TOGGLE)).toHaveAttribute('aria-expanded', 'false')
    await answer(page, request)
    await expectInView(page, request)
  })
}

test('a chat goes on following its end while the answer shows there', async ({ page }) => {
  await openDesktop(page, `${FIXTURE}:shortRunAtEnd`)
  await answer(page, 0)
  await expectInView(page, 0)
  expect(await atEnd(page)).toBe(true)
})

test('a result after an acceptance opens closed updates again', async ({ page }) => {
  await openDesktop(page, `${FIXTURE}:shortRunAtEnd`)
  await answer(page, 4, 'On it.')
  await expectInView(page, 4, 'On it.')
  await page.locator(TOGGLE).click()
  await expect(page.locator(TOGGLE)).toHaveAttribute('aria-expanded', 'false')
  await answer(page, 4)
  await expectInView(page, 4)
})

type Reading = { tops: number[]; stop: boolean; name: string; height: () => number }
declare global {
  var foldedAnswerReading: Reading | undefined
}

/** Scrolls the run just out of view, once the chat has measured it, and opens it there when asked. */
async function readBelowRun(page: Page, open: boolean): Promise<void> {
  // A turn of the wheel leaves the end, which the chat follows until then.
  await page.locator('[data-native-chat-scroll]').hover()
  await page.mouse.wheel(0, -120)
  await page.waitForTimeout(300)
  await expect(async () => {
    const seen = await page.evaluate(() => {
      const root = document.querySelector('[data-native-chat-scroll]')!
      const box = document.querySelector('[data-native-chat-bot-fold]')?.getBoundingClientRect()
      const top = box ? box.top - root.getBoundingClientRect().top : -1
      if (top < 0 || top > root.clientHeight - 60) {
        root.scrollTop += top < 0 ? -200 : 60
        return false
      }
      return true
    })
    expect(seen).toBe(true)
  }).toPass({ intervals: [60], timeout: 15_000 })
  if (open) {
    await page.locator(TOGGLE).click()
    await expect(page.locator(TOGGLE)).toHaveAttribute('aria-expanded', 'true')
    await page.waitForTimeout(700)
  }
  // An opened run is measured again as the reader passes its end, so its foot is found in steps.
  for (let pass = 0; pass < 4; pass += 1) {
    await page.evaluate(() => {
      const root = document.querySelector('[data-native-chat-scroll]')!
      const box = document.querySelector('[data-native-chat-bot-fold]')!.getBoundingClientRect()
      root.scrollTop += box.bottom - root.getBoundingClientRect().top + 320
    })
    await page.waitForTimeout(200)
  }
}

for (const [how, open, wheel] of [
  ['opens leaves the message being read in place', false, 0],
  ['opens leaves the message being read in place while scrolling up', false, -10],
  ['is open leaves the message being read in place while scrolling up', true, -10]
] as const) {
  test(`an answer in a run above that ${how}`, async ({ page }) => {
    await openDesktop(page, `${FIXTURE}:longRunAbove`)
    await readBelowRun(page, open)
    await page.locator('[data-native-chat-scroll]').hover()
    const before = await page.evaluate(() => {
      const edge = document.querySelector('[data-native-chat-scroll]')!.getBoundingClientRect().top
      const read = [...document.querySelectorAll('[data-native-chat-message-author="user"]')].find(
        (ask) => ask.getBoundingClientRect().top > edge
      )!
      const fold = document.querySelector('[data-native-chat-bot-fold]')!
      const reading: Reading = {
        tops: [],
        stop: false,
        name: read.textContent ?? '',
        height: () => fold.getBoundingClientRect().height
      }
      window.foldedAnswerReading = reading
      // An observer's first entry is worked out once the frame is laid out and its resizes answered, so
      // it tells where the message is drawn, not where it stands while the chat still catches up.
      const note = () => {
        const drawn = new IntersectionObserver(([entry]) => {
          drawn.disconnect()
          reading.tops.push(read.isConnected ? entry!.boundingClientRect.top - edge : Number.NaN)
        })
        drawn.observe(read)
        if (!reading.stop) {
          requestAnimationFrame(note)
        }
      }
      note()
      return { height: reading.height(), foldEnd: fold.getBoundingClientRect().bottom - edge }
    })
    expect(before.foldEnd).toBeLessThan(-200)

    // Twelve small turns of the wheel, or none, with the answer among them.
    for (let turn = 0; turn < 12; turn += 1) {
      if (wheel) {
        await page.mouse.wheel(0, wheel)
      }
      if (turn === 3) {
        await answer(page, open ? 99 : 50, 'One.\n\nTwo.\n\nThree.')
      }
      await page.waitForTimeout(30)
    }
    await page.waitForTimeout(600)
    const after = await page.evaluate(() => {
      const reading = window.foldedAnswerReading!
      reading.stop = true
      return { tops: reading.tops, name: reading.name, height: reading.height() }
    })
    expect(after.name).toContain('Later question')
    expect(after.height - before.height).toBeGreaterThan(open ? 30 : 1000)
    // The same message, moved by the wheel and by nothing else, in every frame.
    const moves = after.tops.slice(1).map((top, index) => top - after.tops[index]!)
    expect(Math.max(...moves.map(Math.abs))).toBeLessThanOrEqual(40)
    expect(Math.abs(after.tops.at(-1)! - after.tops[0]! + 12 * wheel)).toBeLessThanOrEqual(2)
  })
}
