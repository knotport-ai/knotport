import { expect, test, type Locator, type Page } from '@playwright/test'

const disclosureSelector = '[data-bot-tree-disclosure]'
const activitySelector = '[data-bot-chat-group-activity]'
const glyphSelector = '[data-bot-chat-activity-glyph]'
const homeSelector = '[data-bot-sidebar-chat="chat-cos"]'

async function box(locator: Locator) {
  const rect = await locator.boundingBox()
  if (!rect || rect.width === 0 || rect.height === 0) {
    throw new Error('Expected a visible element with bounds')
  }
  return rect
}

type Box = Awaited<ReturnType<typeof box>>
const right = (rect: Box) => rect.x + rect.width
const center = (rect: Box) => rect.x + rect.width / 2

async function loadSidebar(page: Page, theme: string, scenario = '') {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  )
  await page.goto(
    `/fixtures.html?id=bots/BotSidebarDisclosure:fullWindow&theme=${theme}${scenario}`,
    {
      waitUntil: 'commit'
    }
  )
  await expect(page.locator(homeSelector)).toBeVisible({ timeout: 70_000 })
  await expect(page.locator('[data-bot-topic-row="knotport"]')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

test.use({ viewport: { width: 1080, height: 680 } })
// A cold fixture server transforms the full workspace shell before rendering the sidebar.
test.describe.configure({ timeout: 90_000 })

for (const theme of ['light', 'dark']) {
  test(`keeps Home and chat disclosures aligned with the topic folders in ${theme}`, async ({
    page
  }) => {
    await loadSidebar(page, theme)
    const home = page.locator(homeSelector)
    const disclosure = home.getByRole('button', { name: 'Unfold Home Chat' })
    await expect(disclosure).toBeVisible()
    const collapsed = await box(disclosure)
    const collapsedIcon = await box(disclosure.locator('svg'))
    const question = home.locator(`${activitySelector}[data-bot-chat-group-activity="needs-you"]`)
    expect(right(await box(question))).toBeLessThanOrEqual(collapsed.x)
    const rail = center(await box(question.locator(glyphSelector)))
    for (const topic of ['knotport', 'timneh', '']) {
      const folder = page.locator(`[data-bot-topic-row="${topic}"] ${disclosureSelector}`)
      expect(await box(folder)).toMatchObject({ x: collapsed.x, width: collapsed.width })
      expect((await box(folder.locator('svg'))).x).toBe(collapsedIcon.x)
    }

    const knotport = page.locator('[data-bot-topic-row="knotport"]')
    expect(center(await box(knotport.locator(glyphSelector)))).toBe(rail)
    await knotport.hover()
    expect((await box(knotport.locator(disclosureSelector))).x).toBe(collapsed.x)

    const child = page.locator('[data-bot-sidebar-chat="loose-running"]')
    expect((await box(child.locator(disclosureSelector))).x).toBe(collapsed.x)
    expect(right(await box(child.locator(activitySelector)))).toBeLessThanOrEqual(collapsed.x)
    expect(center(await box(child.locator(glyphSelector)))).toBe(rail)
    const leaf = page.locator('[data-bot-sidebar-chat="loose-idle"]')
    expect((await box(leaf.locator(disclosureSelector))).x).toBe(collapsed.x)
    expect(right(await box(leaf.locator('[data-chat-trailing] > span')))).toBe(
      right(await box(question))
    )

    await disclosure.click()
    await expect(page.getByText('Check sidebar spacing', { exact: true })).toBeVisible()
    const expanded = home.getByRole('button', { name: 'Fold Home Chat' })
    await page.mouse.move(450, 100)
    expect(await box(expanded)).toEqual(collapsed)
    expect((await box(expanded.locator('svg'))).x).toBe(collapsedIcon.x)
    expect(right(await box(question))).toBeLessThanOrEqual((await box(expanded)).x)

    const bot = page.getByRole('button', { name: 'Fold Supershu' }).locator('..')
    const organization = bot.getByRole('button', { name: 'Chat organization' })
    const botStatus = bot.locator(activitySelector)
    await expect(botStatus).toHaveText('2')
    expect(right(await box(organization))).toBeLessThanOrEqual((await box(botStatus)).x)
    expect(right(await box(botStatus))).toBeLessThanOrEqual(
      (await box(bot.getByRole('button', { name: 'Fold Supershu' }))).x
    )
  })
}

for (const [homeState, indicator] of [
  ['unread', 'unread'],
  ['running', 'running'],
  ['leaf', 'needs-you']
]) {
  test(`keeps the Home ${indicator} indicator in the status column with home=${homeState}`, async ({
    page
  }) => {
    await loadSidebar(page, 'light', `&home=${homeState}`)
    const home = page.locator(homeSelector)
    const status = home.locator(`[data-bot-chat-group-activity="${indicator}"]`)
    const homeSlot = home.locator(disclosureSelector)
    const knotport = page.locator('[data-bot-topic-row="knotport"]')
    expect(right(await box(status))).toBeLessThanOrEqual((await box(homeSlot)).x)
    expect((await box(homeSlot)).x).toBe((await box(knotport.locator(disclosureSelector))).x)
    expect(center(await box(status.locator(glyphSelector)))).toBe(
      center(await box(knotport.locator(glyphSelector)))
    )
    if (homeState === 'leaf') {
      await expect(homeSlot).toHaveAttribute('aria-hidden', 'true')
      await expect(homeSlot.locator('svg')).toHaveCount(0)
    } else {
      await home.getByRole('button', { name: 'Unfold Home Chat' }).click()
      await expect(page.getByText('Check sidebar spacing', { exact: true })).toBeVisible()
    }
  })
}
