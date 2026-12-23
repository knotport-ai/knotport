import { expect, test, type Locator, type Page } from '@playwright/test'

const FIXTURE = 'native-chat/markdown/NativeChatInlinePills'
const ITEM_LINK = '.native-chat-markdown a:has([data-bot-item-status])'

async function open(page: Page, name: string): Promise<void> {
  await page.goto(`/fixtures.html?id=${encodeURIComponent(`${FIXTURE}:${name}`)}&theme=dark`)
  // The first page load compiles the fixture's modules.
  await expect(page.locator('html')).toHaveAttribute('data-fixture-state', 'ready', {
    timeout: 20_000
  })
}

/** The pill's label baseline against its line's, and the glyph's center against the label's. */
function offsets(pill: Locator, label: string, glyph: string) {
  return pill.evaluate(
    (el, [labelSelector, glyphSelector]) => {
      const marker = () => {
        const probe = document.createElement('span')
        probe.style.cssText = 'display:inline-block;width:0;height:0'
        return probe
      }
      const text = el.querySelector(labelSelector!)!
      const center = (node: Element) => {
        const box = node.getBoundingClientRect()
        return (box.top + box.bottom) / 2
      }
      const icon = center(el.querySelector(glyphSelector!)!) - center(text)
      const outside = marker()
      const inside = marker()
      // Unwrapped, so the probe can't end up on the line above the pill's.
      const line = el.parentElement!
      line.style.whiteSpace = 'nowrap'
      el.before(outside)
      text.prepend(inside)
      const baseline =
        inside.getBoundingClientRect().bottom - outside.getBoundingClientRect().bottom
      const pillCenter = center(el) - center(text)
      outside.remove()
      inside.remove()
      line.style.whiteSpace = ''
      return { baseline, icon, pillCenter }
    },
    [label, glyph] as const
  )
}

function expectAligned(offset: { baseline: number; icon: number; pillCenter: number }): void {
  expect(Math.abs(offset.baseline), 'label baseline').toBeLessThanOrEqual(0.1)
  expect(Math.abs(offset.icon), 'icon center').toBeLessThanOrEqual(0.6)
  expect(Math.abs(offset.pillCenter), 'pill center').toBeLessThanOrEqual(0.1)
}

test('item links sit on the baseline of the prose around them', async ({ page }) => {
  await open(page, 'prose')
  const pills = page.locator(ITEM_LINK)
  await expect(pills).toHaveCount(7)
  for (const pill of await pills.all()) {
    expectAligned(await offsets(pill, '.truncate', '[data-bot-item-status]'))
  }
})

test('item links keep every line of a wrapped paragraph the same height', async ({ page }) => {
  await open(page, 'prose')
  const paragraph = page.locator('.native-chat-markdown p').last()
  const { height, lineHeight } = await paragraph.evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    lineHeight: Number.parseFloat(getComputedStyle(el).lineHeight)
  }))
  const lines = height / lineHeight
  expect(lines).toBeGreaterThan(2)
  expect(Math.abs(lines - Math.round(lines))).toBeLessThan(0.02)
})

test('the approval line’s tool chip sits on its sentence’s baseline', async ({ page }) => {
  await open(page, 'prose')
  const chip = page.locator('[data-native-chat-approval-record] .inline-flex')
  expectAligned(await offsets(chip, '.truncate', 'svg'))
})

test('composer pills sit on the baseline of the text being written', async ({ page }) => {
  await open(page, 'composer')
  const pill = page.locator('[data-variant="promptPill"]')
  expectAligned(await offsets(pill, '.truncate', 'svg'))
})
