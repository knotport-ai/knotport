// Settings sections keep their exact place when a read is refused, as settings-async.spec.ts checks when it
// answers: a first read that fails stands where its placeholder stood, with one way to try again, and a
// refresh that fails keeps what is on screen and says so the way that place says notices.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { catalogWord, contentInsets, LANGUAGES, unseenWords } from './catalog-words'
import {
  FIXTURE_THEMES,
  measureAsync,
  measureGrowth,
  openDesktop,
  recordAsync,
  type FixtureTheme
} from './click-geometry'
import { deferApi } from './deferred-api'
import { refuseApi } from './refused-api'

/** A section whose first read is refused. */
type FirstRead = {
  /** The fixture page that shows it. */
  fixture: string
  /**
   * The `window.api` calls that read it; `runtime.call:<method>` is one method of the runtime's, whose
   * other methods answer as usual.
   */
  calls: readonly string[]
  /** Shown once the read has answered. */
  answered: string | ((section: Locator) => Locator)
  /** Says the read failed. */
  failed: string
  /** Every control on the section that reads it again. */
  retries: RegExp
  /**
   * What answered beside the failure is a list of unknown length: with nothing remembered it may grow
   * below, as settings-async.spec.ts lets it.
   */
  anyLength?: boolean
  /** Says the failure in more than one place, of which only one is announced. */
  announcedOnce?: true
}

/** A section whose read again is refused as well, with its rows on screen. */
type Section = FirstRead & {
  /** Says a read again failed, where the toast words it differently. */
  failedAgain?: string
  /** Makes the section read again with its rows on screen. */
  reread: (page: Page, section: Locator) => Promise<void>
  /** How a failed read again says so: a notice sliding open above the rows, or a toast over the page. */
  notice: 'slot' | 'toast'
  /** Controls that read it again while its rows are on screen; phones read again on their own. */
  retriesWithRows: number
}

/** Leaving the section and coming back, which reads it again over what it last showed. */
const revisit = async (page: Page): Promise<void> => {
  const toggle = page.locator('[data-open-page]')
  await toggle.click()
  await toggle.click()
}

const ACCOUNTS = {
  fixture: 'settings-failed-answers:providerAccounts',
  failed: 'Couldn’t load accounts',
  failedAgain: 'Could not load provider accounts.',
  retries: /^Try again$/,
  reread: revisit,
  notice: 'toast',
  retriesWithRows: 0,
  anyLength: true
} as const

const MCP = {
  fixture: 'settings-failed-answers:mcpServers',
  answered: 'tracker.example.test/mcp',
  failed: 'Couldn’t load MCP servers',
  retries: /^(Try again|Refresh)$/,
  reread: (_page: Page, section: Locator) =>
    section.getByRole('button', { name: 'Refresh', exact: true }).click(),
  notice: 'toast',
  retriesWithRows: 1
} as const

const SECTIONS: Record<string, Section> = {
  sessions: {
    fixture: 'settings-async-pages:sessions',
    calls: ['pty.management.listSessions'],
    answered: 'project-2',
    failed: 'Couldn’t load sessions',
    retries: /^(Try again|Refresh)$/,
    reread: (_page, section) =>
      section.getByRole('button', { name: 'Refresh', exact: true }).click(),
    notice: 'slot',
    retriesWithRows: 1
  },
  recipes: {
    fixture: 'settings-failed-answers:recipes',
    calls: ['ephemeralVm.listRecipeCatalog'],
    answered: 'GPU box',
    failed: 'Couldn’t load Cloud VM recipes',
    retries: /^(Try again|Refresh Cloud VM recipes)$/,
    reread: (_page, section) =>
      section.getByRole('button', { name: 'Refresh Cloud VM recipes' }).click(),
    notice: 'toast',
    retriesWithRows: 1
  },
  phones: {
    fixture: 'settings-failed-answers:phones',
    calls: ['mobile.listDevices'],
    answered: 'Test phone',
    failed: 'Couldn’t load paired phones',
    retries: /^Try again$/,
    reread: (page) =>
      page.evaluate(() => {
        window.dispatchEvent(new Event('fixture-devices-changed'))
      }),
    notice: 'toast',
    retriesWithRows: 0
  },
  claudeAccounts: { ...ACCOUNTS, calls: ['claudeAccounts.list'], answered: 'build@example.test' },
  codexAccounts: { ...ACCOUNTS, calls: ['codexAccounts.list'], answered: 'ci@example.test' },
  bothAccounts: {
    ...ACCOUNTS,
    calls: ['claudeAccounts.list', 'codexAccounts.list'],
    answered: 'build@example.test',
    announcedOnce: true
  },
  mcpServers: {
    ...MCP,
    calls: ['runtime.call:mcpServers.list', 'runtime.call:mcpServers.discover']
  },
  // The agents' servers still answer, below Yours.
  mcpList: { ...MCP, calls: ['runtime.call:mcpServers.list'], anyLength: true },
  cli: {
    fixture: 'settings-failed-answers:cli',
    calls: ['cli.getInstallStatus'],
    answered: (section) => section.getByRole('switch', { disabled: false }),
    failed: 'Couldn’t load CLI status',
    failedAgain: 'Couldn’t refresh CLI status',
    retries: /^(Try again|Refresh CLI status)$/,
    reread: (_page, section) => section.getByRole('button', { name: 'Refresh CLI status' }).click(),
    notice: 'toast',
    retriesWithRows: 1
  },
  agyAccounts: {
    fixture: 'settings-failed-answers:agyAccounts',
    calls: ['runtime.call:accounts.antigravityList'],
    answered: 'home@example.test',
    failed: 'Couldn’t load agy accounts',
    retries: /^(Try again|Refresh accounts)$/,
    reread: (_page, section) => section.getByRole('button', { name: 'Refresh accounts' }).click(),
    notice: 'toast',
    retriesWithRows: 1
  },
  botSkills: {
    fixture: 'settings-failed-answers:botSkills',
    calls: ['runtime.call:bots.skillProjects.scan'],
    answered: 'website',
    failed: 'Couldn’t load skills',
    retries: /^Try again$/,
    reread: revisit,
    notice: 'toast',
    retriesWithRows: 0
  }
}

// Cleanup activity reads again only from its own Try again, which a failed first read offers.
const FIRST_READS: Record<string, FirstRead> = {
  cleanupActivity: {
    fixture: 'settings-failed-answers:cleanupActivity',
    calls: ['runtime.call:workspaceCleanup.report'],
    answered: 'login-form',
    failed: 'Couldn’t load activity',
    retries: /^Try again$/
  }
}

test.use({ viewport: { width: 900, height: 1400 } })

const ANCHORS = { page: '[data-page]', below: '[data-below]' }

function sectionPage(
  page: Page,
  { fixture, answered, failed, retries }: FirstRead,
  theme: FixtureTheme
) {
  const toggle = page.locator('[data-open-page]')
  const section = page.locator('[data-page]')
  return {
    section,
    answer: (typeof answered === 'string'
      ? section.getByText(answered)
      : answered(section)
    ).first(),
    // Two lists unknown at once say it in each one's place.
    failure: section.getByText(failed, { exact: true }).first(),
    // Unseen controls keep their places but are no control to anyone, so only seen ones count.
    retries: section.getByRole('button', { name: retries }),
    launch: () => openDesktop(page, `settings/${fixture}`, theme),
    open: () => toggle.click(),
    leave: () => toggle.click()
  }
}

for (const [name, spec] of Object.entries({ ...SECTIONS, ...FIRST_READS })) {
  for (const theme of FIXTURE_THEMES) {
    test(`${name} holds still when its first read fails in the ${theme} theme`, async ({
      page
    }, info) => {
      const { answer, failure, retries, launch, open } = sectionPage(page, spec, theme)
      // An earlier launch leaves its row counts behind for the next one's placeholders.
      await launch()
      await open()
      await expect(answer).toBeVisible()

      for (const visit of ['remembered', 'cold'] as const) {
        await launch()
        if (visit === 'cold') {
          await page.evaluate(() => localStorage.clear())
          await launch()
        }
        const held = await refuseApi(page, spec.calls)
        await open()
        await held.untilCalled()
        const measure = spec.anyLength && visit === 'cold' ? measureGrowth : measureAsync
        await measure(info, `${theme} ${name} ${visit} refused`, page, ANCHORS, held.refuse, {
          rendered: () => expect(failure).toBeVisible()
        })
        await expect(answer).toBeHidden()
        await expect(retries).toHaveCount(1)
        await expect(retries).toHaveAccessibleName('Try again')
        if (spec.announcedOnce) {
          await expect(page.getByText(spec.failed, { exact: true })).toHaveCount(2)
          await expect(page.getByRole('status').filter({ hasText: spec.failed })).toHaveCount(1)
        }
      }
    })
  }
}

for (const [name, spec] of Object.entries(SECTIONS)) {
  for (const theme of FIXTURE_THEMES) {
    test(`${name} keeps its rows when a read again fails in the ${theme} theme`, async ({
      page
    }, info) => {
      const { section, answer, retries, launch, open } = sectionPage(page, spec, theme)
      await launch()
      await open()
      await expect(answer).toBeVisible()
      const held = await refuseApi(page, spec.calls)
      await spec.reread(page, section)
      await held.untilCalled()
      if (spec.notice === 'toast') {
        // The toast floats over the page, so nothing on it moves.
        await measureAsync(info, `${theme} ${name} refused again`, page, ANCHORS, held.refuse, {
          rendered: () =>
            expect(
              page.locator('[data-sonner-toast]').getByText(spec.failedAgain ?? spec.failed)
            ).toBeVisible()
        })
      } else {
        // The notice slides open above the rows instead of jumping them down at once; the fixtures reduce
        // motion, where it opens at once by design, so this one look is taken with motion on.
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        const recording = await recordAsync(
          info,
          `${theme} ${name} refused again`,
          page,
          ANCHORS,
          held.refuse,
          {
            rendered: () => expect(section.getByRole('alert')).toHaveText(spec.failed)
          }
        )
        const tops = new Set(recording.frames.map(({ boxes }) => Math.round(boxes.below.y)))
        expect(tops.size).toBeGreaterThan(2)
      }
      await expect(answer).toBeVisible()
      await expect(retries).toHaveCount(spec.retriesWithRows)
    })
  }
}

for (const theme of FIXTURE_THEMES) {
  test(`paired phones land in place when none are paired in the ${theme} theme`, async ({
    page
  }, info) => {
    const section = page.locator('[data-page]')
    await openDesktop(page, 'settings/settings-failed-answers:noPhones', theme)
    const held = await deferApi(page, 'mobile.listDevices')
    await page.locator('[data-open-page]').click()
    await held.untilCalled()
    await measureAsync(info, `${theme} no phones`, page, ANCHORS, held.release, {
      rendered: () =>
        expect(section.getByText('No devices paired yet.', { exact: true })).toBeVisible()
    })
  })
}

const SCAN_SENTENCE = 'No devices paired yet. Scan the QR code with the Knotport mobile app.'
const NO_QR_SENTENCE = 'No devices paired yet.'

/** Puts a pairing QR code on the page, or takes it away, which picks the sentence for no phones. */
const showQrCode = (page: Page, shown: boolean) => () =>
  page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('fixture-qr-code', { detail }))
  }, shown)

/** The placeholder's bars as they are drawn for these words. */
const barsFor = (section: Locator, words: string) =>
  section.locator('[data-slot="skeleton-text"]:visible', { hasText: words })

/** Two frames, long enough for a change that shows nothing on screen to have laid out. */
const nextFrames = (page: Page) => () =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )

/** A Settings group's width at the app's narrowest supported window, 600px wide. */
const NARROWEST_GROUP = 252

/** Opens the page with no phones paired, as wide as the fixture draws it or as narrow as the app goes. */
async function openNoPhones(page: Page, narrowest: boolean): Promise<void> {
  await openDesktop(page, 'settings/settings-failed-answers:noPhones', 'light')
  if (narrowest) {
    await page.addStyleTag({ content: `[data-page] { width: ${NARROWEST_GROUP}px; }` })
  }
}

// The empty sentence's label keeps room for either sentence, and so does its placeholder: the QR code
// coming or going swaps the words in place while the phones are read, once none came back, and after a
// failed read, and each answer lands where the placeholder stood.
for (const narrowest of [false, true]) {
  const at = narrowest ? ' at the narrowest width' : ''
  test(`paired phones keep their place while the QR code comes and goes${at}`, async ({
    page
  }, info) => {
    const section = page.locator('[data-page]')
    await openNoPhones(page, narrowest)
    const held = await deferApi(page, 'mobile.listDevices')
    await page.locator('[data-open-page]').click()
    await held.untilCalled()
    await expect(section.getByRole('status', { name: 'Loading paired phones' })).toBeVisible()
    await measureAsync(
      info,
      `QR code shown while loading${at}`,
      page,
      ANCHORS,
      showQrCode(page, true),
      { rendered: () => expect(barsFor(section, SCAN_SENTENCE)).toHaveCount(1) }
    )
    await measureAsync(info, `none paired, with a QR code${at}`, page, ANCHORS, held.release, {
      rendered: () => expect(section.getByText(SCAN_SENTENCE, { exact: true })).toBeVisible()
    })
    await measureAsync(
      info,
      `QR code gone while none paired${at}`,
      page,
      ANCHORS,
      showQrCode(page, false),
      { rendered: () => expect(section.getByText(NO_QR_SENTENCE, { exact: true })).toBeVisible() }
    )
  })

  test(`a failed read of paired phones keeps its place while the QR code comes and goes${at}`, async ({
    page
  }, info) => {
    const section = page.locator('[data-page]')
    await openNoPhones(page, narrowest)
    const held = await refuseApi(page, ['mobile.listDevices'])
    await page.locator('[data-open-page]').click()
    await held.untilCalled()
    await measureAsync(info, `paired phones refused${at}`, page, ANCHORS, held.refuse, {
      rendered: () =>
        expect(section.getByText('Couldn’t load paired phones', { exact: true })).toBeVisible()
    })
    await measureAsync(
      info,
      `QR code shown after a failure${at}`,
      page,
      ANCHORS,
      showQrCode(page, true),
      // The failure's unseen copy of the placeholder holds the place, so nothing on screen changes.
      { rendered: nextFrames(page) }
    )
    const retry = section.getByRole('button', { name: 'Try again' })
    await measureAsync(info, `paired phones read again${at}`, page, ANCHORS, () => retry.click(), {
      rendered: () => expect(section.getByText(SCAN_SENTENCE, { exact: true })).toBeVisible()
    })
  })
}

/** Where the line below sits at each width, as the page draws the section that wide. */
const belowAtWidths = (page: Page, widths: readonly number[]) =>
  page.evaluate((all) => {
    const section = document.querySelector<HTMLElement>('[data-page]')
    const below = document.querySelector('[data-below]')
    if (!section || !below) {
      throw new Error('The page or the line below is missing')
    }
    const tops = all.map((width) => {
      section.style.width = `${width}px`
      return below.getBoundingClientRect().y
    })
    section.style.width = ''
    return tops
  }, widths)

const widthsFrom = (from: number, to: number): number[] =>
  Array.from({ length: (to - from) / 2 + 1 }, (_, index) => from + index * 2)

// Try again follows the failed sentence and wraps with it, so the failure takes no more lines than the
// placeholder at any width. These are the widths where, set beside the sentence, it took one line more.
const TRANSLATED_WIDTHS = [
  { language: 'Russian', fixture: 'noPhonesRussian', widths: widthsFrom(252, 266) },
  { language: 'German', fixture: 'noPhonesGerman', widths: widthsFrom(258, 296) },
  { language: 'Portuguese', fixture: 'noPhonesPortuguese', widths: widthsFrom(262, 268) }
]

for (const { language, fixture, widths } of TRANSLATED_WIDTHS) {
  test(`a failed read of paired phones keeps the placeholder's place in ${language} from ${widths[0]} to ${widths.at(-1)}px`, async ({
    page
  }) => {
    const section = page.locator('[data-page]')
    await openDesktop(page, `settings/settings-failed-answers:${fixture}`, 'light')
    const held = await refuseApi(page, 'mobile.listDevices')
    await page.locator('[data-open-page]').click()
    await held.untilCalled()
    await expect(section.locator('[role="status"][aria-busy="true"]')).toBeVisible()
    const placeholder = await belowAtWidths(page, widths)
    const failure = section.locator('[role="status"]:not([aria-busy])')
    const retry = section.getByRole('button')
    const unmoved = async (step: string) => {
      const tops = await belowAtWidths(page, widths)
      const moved = widths.filter((_, index) => Math.abs(tops[index]! - placeholder[index]!) > 0.5)
      expect(moved, `${language}, ${step}: widths where the line below moved`).toEqual([])
    }
    await held.refuse()
    await expect(failure).toBeVisible()
    await unmoved('refused')
    const again = await refuseApi(page, 'mobile.listDevices')
    await retry.click()
    await again.untilCalled()
    await expect(retry).toHaveAttribute('aria-busy', 'true')
    await unmoved('trying again')
    await again.refuse()
    await expect(retry).toBeEnabled()
    await unmoved('refused again')
    await retry.click()
    await expect(failure).toHaveCount(0)
    await unmoved('none paired')
  })
}

/** Holds every runtime call of one method until `release`, which runs them for real, as later ones run. */
async function holdRuntime(page: Page, method: string) {
  const handle = await page.evaluateHandle((wanted) => {
    const owner = window.api.runtime
    const original = owner.call
    let released = false
    let running = 0
    const held: (() => void)[] = []
    const run = async (args: unknown[]): Promise<unknown> => {
      running++
      try {
        return await Reflect.apply(original, owner, args)
      } finally {
        running--
      }
    }
    Reflect.set(owner, 'call', (...args: unknown[]) => {
      const request: unknown = args[0]
      const asked =
        typeof request === 'object' && request !== null ? Reflect.get(request, 'method') : null
      if (released || asked !== wanted) {
        return Reflect.apply(original, owner, args)
      }
      return new Promise<unknown>((resolve, reject) => {
        held.push(() => {
          run(args).then(resolve, reject)
        })
      })
    })
    return {
      waiting: () => held.length + running,
      release: () => {
        released = true
        held.splice(0).forEach((go) => go())
      }
    }
  }, method)
  return {
    untilCalled: () =>
      expect.poll(() => handle.evaluate((held) => held.waiting())).toBeGreaterThan(0),
    release: () => handle.evaluate((held) => held.release()),
    untilAnswered: () => expect.poll(() => handle.evaluate((held) => held.waiting())).toBe(0)
  }
}

/** The page's logged MCP failures, as the console printed them. */
function mcpLog(page: Page): string[] {
  const lines: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().startsWith('[mcp-servers]')) {
      lines.push(message.text())
    }
  })
  return lines
}

const mcpToast = (page: Page) => page.locator('[data-sonner-toast]').getByText(MCP.failed)

/** One half of the MCP read refused, with every group remembered from a visit before. */
const MCP_HALVES = {
  // The agents' servers are refused: Yours keeps its rows and In your agents keeps its place.
  agents: {
    label: 'look through the agents',
    fixture: 'settings-failed-answers:mcpServers',
    calls: ['runtime.call:mcpServers.discover'],
    kept: 'Tracker',
    group: 'In your agents',
    // The agents' servers are read on their own, so their place offers Try again itself.
    says: MCP.failed,
    lost: 'Files'
  },
  // The list is refused: the agents' servers stay, and From plugins keeps its place beside Yours.
  list: {
    label: 'list',
    fixture: 'settings-failed-answers:mcpPluginServers',
    calls: ['runtime.call:mcpServers.list'],
    kept: 'Files',
    group: 'From plugins',
    // The plugins' servers come with the list, which Try again in Yours reads again.
    says: 'Loads with your servers above',
    lost: 'Notes plugin'
  }
}

/** A group of the MCP page, found by its title. */
function mcpGroup(page: Page, title: string): Locator {
  return page
    .locator('[data-page] [data-settings-group]')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
}

for (const [half, spec] of Object.entries(MCP_HALVES)) {
  for (const theme of FIXTURE_THEMES) {
    test(`MCP keeps every remembered group in place when only its ${spec.label} fails in the ${theme} theme`, async ({
      page
    }, info) => {
      const section = page.locator('[data-page]')
      const toggle = page.locator('[data-open-page]')
      const launch = () => openDesktop(page, `settings/${spec.fixture}`, theme)
      await launch()
      await toggle.click()
      await expect(section.getByText(spec.lost, { exact: true })).toBeVisible()

      await launch()
      const held = await refuseApi(page, spec.calls)
      await toggle.click()
      await held.untilCalled()
      await measureAsync(info, `${theme} MCP ${half} refused`, page, ANCHORS, held.refuse, {
        rendered: () => expect(section.getByText(MCP.failed, { exact: true }).first()).toBeVisible()
      })
      await expect(section.getByText(spec.kept, { exact: true })).toBeVisible()
      await expect(section.getByText(spec.group, { exact: true })).toBeVisible()
      await expect(section.getByText(spec.lost, { exact: true })).toBeHidden()
      // The group says what it waits on, and the failure itself is said once, where Try again is.
      await expect(mcpGroup(page, spec.group).getByText(spec.says, { exact: true })).toBeVisible()
      await expect(section.getByText(MCP.failed, { exact: true })).toHaveCount(1)
      const retries = section.getByRole('button', { name: MCP.retries })
      await expect(retries).toHaveCount(1)
      await expect(retries).toHaveAccessibleName('Try again')
      // Said in its place and heard once, with no toast on top.
      await expect(section.getByRole('status').filter({ hasText: MCP.failed })).toHaveCount(1)
      await expect(mcpToast(page)).toHaveCount(0)

      // Its group isn't remembered as empty: the next visit holds its place again while it reads.
      await launch()
      const next = await refuseApi(page, spec.calls)
      await toggle.click()
      await next.untilCalled()
      await expect(section.getByText(spec.group, { exact: true })).toBeVisible()
    })
  }

  test(`MCP says when only its ${spec.label} fails with nothing remembered`, async ({
    page
  }, info) => {
    const section = page.locator('[data-page]')
    await openDesktop(page, `settings/${spec.fixture}`, 'light')
    await page.evaluate(() => localStorage.clear())
    await openDesktop(page, `settings/${spec.fixture}`, 'light')
    const held = await refuseApi(page, spec.calls)
    await page.locator('[data-open-page]').click()
    await held.untilCalled()
    // The half that answered may be longer than the placeholder guessed, so it may grow below.
    await measureGrowth(info, `light MCP ${half} refused cold`, page, ANCHORS, held.refuse, {
      rendered: () => expect(section.getByText(spec.kept, { exact: true })).toBeVisible()
    })
    if (half === 'agents') {
      // Nothing held its place, so the toast says it, and Refresh is the one way to read again.
      await expect(mcpToast(page)).toBeVisible()
      await expect(section.getByRole('button', { name: MCP.retries })).toHaveAccessibleName(
        'Refresh'
      )
    } else {
      await expect(section.getByText(MCP.failed, { exact: true })).toHaveCount(1)
      await expect(mcpToast(page)).toHaveCount(0)
    }
  })
}

// From plugins, held while the list is refused, says it loads with Yours in every language: read whole,
// in the height its bars held and inside its group's frame, with nothing on the page moving, as wide as
// the fixture draws the page and as narrow as the app draws a Settings group.
for (const narrowest of [false, true]) {
  for (const language of LANGUAGES) {
    const at = narrowest ? ' at the narrowest width' : ''
    test(`MCP's From plugins says it loads with Yours, whole and in its place, in ${language}${at}`, async ({
      page
    }, info) => {
      const words = (key: string): string => catalogWord(language, key)
      const spec = MCP_HALVES.list
      const section = page.locator('[data-page]')
      const toggle = page.locator('[data-open-page]')
      // The fixture reads its language from the address, after its name.
      const launch = async () => {
        await openDesktop(page, `settings/${spec.fixture}&language=${language}`, 'light')
        if (narrowest) {
          await page.addStyleTag({ content: `[data-page] { width: ${NARROWEST_GROUP}px; }` })
        }
      }
      await launch()
      await toggle.click()
      await expect(section.getByText(spec.lost, { exact: true })).toBeVisible()

      await launch()
      const held = await refuseApi(page, spec.calls)
      await toggle.click()
      await held.untilCalled()
      const group = mcpGroup(page, words('settings.mcpServers.fromPlugins'))
      const card = group.locator('[data-settings-group-card]')
      if (narrowest) {
        expect((await card.boundingBox())?.width).toBeCloseTo(NARROWEST_GROUP, 0)
      }
      const said = group.getByText(words('emptyState.settings.mcpPluginsLoadWithYours'), {
        exact: true
      })
      const name = `light MCP list refused in ${language}${at}`
      await measureAsync(info, name, page, ANCHORS, held.refuse, {
        rendered: () => expect(said).toBeVisible()
      })
      expect(await unseenWords(said, card)).toEqual({})
      expect(await unseenWords(said, group.locator('[inert]').first())).toEqual({})
      // Yours' failed row keeps the card's inset on both sides, however wide its unseen bars are.
      const failedRow = section.locator('[data-empty-state]').filter({
        has: page.getByRole('button', { name: words('emptyState.retry') })
      })
      const failedCard = section.locator('[data-settings-group-card]').filter({
        has: page.locator('[data-empty-state]').filter({
          has: page.getByRole('button', { name: words('emptyState.retry') })
        })
      })
      const insets = await contentInsets(failedRow, failedCard)
      expect(insets.left).toBeCloseTo(0, 1)
      expect(insets.right).toBeCloseTo(0, 1)
      await expect(
        section.getByText(words('emptyState.settings.mcpLoadFailed'), { exact: true })
      ).toHaveCount(1)
    })
  }
}

test('a dismissed MCP notice stays dismissed when the problems check ends after it', async ({
  page
}) => {
  const section = page.locator('[data-page]')
  await openDesktop(page, `settings/${MCP.fixture}`, 'light')
  await page.locator('[data-open-page]').click()
  await expect(section.getByText(MCP.answered)).toBeVisible()
  const check = await holdRuntime(page, 'mcpServers.problems')
  const listed = await refuseApi(page, ['runtime.call:mcpServers.list'])
  const refresh = section.getByRole('button', { name: 'Refresh', exact: true })
  await refresh.click()
  await listed.untilCalled()
  await check.untilCalled()
  await listed.refuse()
  await expect(mcpToast(page)).toBeVisible()
  await page.getByRole('button', { name: 'Close toast' }).click()
  await expect(mcpToast(page)).toHaveCount(0)
  await check.release()
  await check.untilAnswered()
  await expect(refresh).toBeEnabled()
  // No new read was made, so nothing new is said.
  await page.waitForTimeout(500)
  await expect(mcpToast(page)).toHaveCount(0)
})

test('an MCP read refused again on reopening, or after a change elsewhere, says so and logs why', async ({
  page
}) => {
  const section = page.locator('[data-page]')
  const toggle = page.locator('[data-open-page]')
  const logged = mcpLog(page)
  await openDesktop(page, `settings/${MCP.fixture}`, 'light')
  await toggle.click()
  await expect(section.getByText(MCP.answered)).toBeVisible()
  const refusedOnce = async (start: () => Promise<void>, reads: number) => {
    const held = await refuseApi(page, ['runtime.call:mcpServers.list'])
    await start()
    await held.untilCalled()
    await held.refuse()
    await expect(mcpToast(page)).toBeVisible()
    await expect(section.getByText(MCP.answered)).toBeVisible()
    await expect.poll(() => logged.length).toBe(reads)
    expect(logged.at(-1)).toContain('service busy')
    await page.getByRole('button', { name: 'Close toast' }).click()
    await expect(mcpToast(page)).toHaveCount(0)
  }
  await refusedOnce(() => section.getByRole('button', { name: 'Refresh', exact: true }).click(), 1)
  // Leaving and coming back reads again: the same refusal is a new one.
  await refusedOnce(async () => {
    await toggle.click()
    await toggle.click()
  }, 2)
  // Another client changing the servers reads again too.
  await refusedOnce(
    () =>
      page.evaluate(() => {
        window.dispatchEvent(
          new CustomEvent('knotport:mcp-servers-changed', { detail: { hostId: 'local' } })
        )
      }),
    3
  )
})

// The list is refused while the agents' servers answer; Try again then loses both reads. The failure
// stays said once, in Yours with its Try again, and no toast repeats it.
test('an MCP retry that loses both reads says the failure once, in Yours', async ({ page }) => {
  const section = page.locator('[data-page]')
  const logged = mcpLog(page)
  await openDesktop(page, `settings/${MCP.fixture}`, 'light')
  const listed = await refuseApi(page, ['runtime.call:mcpServers.list'])
  await page.locator('[data-open-page]').click()
  await listed.untilCalled()
  await listed.refuse()
  await expect(section.getByText('Files', { exact: true })).toBeVisible()
  await expect(section.getByText(MCP.failed, { exact: true })).toHaveCount(1)
  await expect.poll(() => logged.length).toBe(1)

  const both = await refuseApi(page, [
    'runtime.call:mcpServers.list',
    'runtime.call:mcpServers.discover'
  ])
  // Every toast saying the failure from here on, even one that has gone again by the end.
  const toasted = await page.evaluateHandle((failed) => {
    const seen = new Set<Element>()
    new MutationObserver(() => {
      for (const toast of document.querySelectorAll('[data-sonner-toast]')) {
        if (toast.textContent?.includes(failed)) {
          seen.add(toast)
        }
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
    return seen
  }, MCP.failed)
  const retry = section.getByRole('button', { name: 'Try again' })
  await retry.click()
  await both.untilCalled()
  await both.refuse()
  // Both refusals are logged, and the read has ended once Try again can be pressed again.
  await expect.poll(() => logged.length).toBe(3)
  await expect(retry).toBeEnabled()
  await expect(section.getByText('Files', { exact: true })).toBeVisible()
  await expect(section.getByText(MCP.failed, { exact: true })).toHaveCount(1)
  // A toast would follow the read's end within a few frames; give it longer than that to show.
  await page.waitForTimeout(500)
  expect(await toasted.evaluate((seen) => seen.size)).toBe(0)
  await expect(mcpToast(page)).toHaveCount(0)
})

const POPUP = { popup: '[data-slot="popover-content"]' }

/** Link a project's picker, on a computer with no projects or with three. */
const PICKERS = {
  'no projects': { fixture: 'settings-failed-answers:botSkills', choice: null },
  'three projects': { fixture: 'settings-failed-answers:botSkillProjects', choice: 'handbook' }
}

for (const [projects, spec] of Object.entries(PICKERS)) {
  for (const visit of ['first', 'later'] as const) {
    test(`the project picker with ${projects} keeps its size when its ${visit} scan fails`, async ({
      page
    }, info) => {
      const logged: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error' && message.text().includes('(every project) failed')) {
          logged.push(message.text())
        }
      })
      const section = page.locator('[data-page]')
      const popup = page.locator(POPUP.popup)
      const link = section.getByText('Link a project')
      await openDesktop(page, `settings/${spec.fixture}`, 'light')
      await page.locator('[data-open-page]').click()
      await expect(section.getByText('2 skills')).toBeVisible()
      if (visit === 'later') {
        await link.click()
        await expect(
          spec.choice
            ? popup.getByRole('option', { name: new RegExp(spec.choice) })
            : popup.getByText('No projects yet')
        ).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(popup).toHaveCount(0)
      }
      const held = await refuseApi(page, ['runtime.call:bots.skillProjects.scan'])
      await link.click()
      await held.untilCalled()
      await measureAsync(info, `picker ${projects} ${visit} refused`, page, POPUP, held.refuse, {
        rendered: () => expect(popup.getByText('Couldn’t load skills')).toBeVisible()
      })
      // Never a failure and an empty list at once, and one way to try again.
      await expect(popup.getByText('No projects yet')).toBeHidden()
      await expect(popup.getByRole('button', { name: 'Try again' })).toHaveCount(1)
      // The choices read before stay usable; with none read, none is offered.
      await (spec.choice && visit === 'later'
        ? expect(popup.getByRole('option', { name: new RegExp(spec.choice) })).toBeEnabled()
        : expect(popup.getByRole('option')).toHaveCount(0))
      await expect.poll(() => logged.length).toBe(1)
    })
  }
}

const SCAN = 'runtime.call:bots.skillProjects.scan'

/** Opens Link a project once, so its scan has answered, and closes it again. */
async function scanOnce(page: Page, link: Locator): Promise<void> {
  const popup = page.locator(POPUP.popup)
  await link.click()
  await expect(popup.getByRole('option', { name: /handbook/ })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(popup).toHaveCount(0)
}

// Enter and Space press Try again in either place the picker says a refused scan, and choose no project.
for (const visit of ['first', 'later'] as const) {
  for (const key of ['Enter', 'Space'] as const) {
    test(`${key} on Try again reads a ${visit} refused scan again and links no project`, async ({
      page
    }) => {
      const linked: string[] = []
      page.on('console', (message) => {
        if (message.text().startsWith('[fixture] linked projects')) {
          linked.push(message.text())
        }
      })
      const popup = page.locator(POPUP.popup)
      const link = page.locator('[data-page]').getByText('Link a project')
      await openDesktop(page, 'settings/settings-failed-answers:botSkillProjects', 'light')
      await page.locator('[data-open-page]').click()
      if (visit === 'later') {
        await scanOnce(page, link)
      }
      const held = await refuseApi(page, [SCAN])
      await link.click()
      await held.untilCalled()
      await held.refuse()
      await expect(popup.getByText('Couldn’t load skills')).toBeVisible()
      if (visit === 'later') {
        // A search leaves one project highlighted, which Enter in the menu chooses.
        await page.keyboard.type('handbook')
        await expect(popup.getByRole('option')).toHaveCount(1)
      }
      await page.keyboard.press('Tab')
      await expect(popup.getByRole('button', { name: 'Try again' })).toBeFocused()
      await page.keyboard.press(key)
      await expect.poll(held.calls).toBe(2)
      await expect(popup.getByText('Couldn’t load skills')).toBeHidden()
      expect(linked).toEqual([])
    })
  }
}

// The notice beside the search field after a later refused scan is read whole in every language, the
// field keeps its placeholder's width, and the choices stay where they were.
for (const language of LANGUAGES) {
  test(`the project picker says a later refused scan in full beside a whole search field in ${language}`, async ({
    page
  }, info) => {
    const words = (key: string): string => catalogWord(language, key)
    const popup = page.locator(POPUP.popup)
    const link = page.locator('[data-page]').getByText(words('settings.bots.skills.link'))
    // The fixture reads its language from the address, after its name.
    await openDesktop(
      page,
      `settings/settings-failed-answers:botSkillProjects&language=${language}`,
      'light'
    )
    await page.locator('[data-open-page]').click()
    await scanOnce(page, link)
    const held = await refuseApi(page, [SCAN])
    await link.click()
    await held.untilCalled()
    const anchors = { ...POPUP, choice: `${POPUP.popup} [cmdk-item]` }
    await measureAsync(info, `picker ${language} later refused`, page, anchors, held.refuse, {
      rendered: () =>
        expect(popup.getByRole('status')).toHaveText(words('emptyState.settings.skillsLoadFailed'))
    })
    const fit = await popup.locator('[data-cmdk-input-wrapper]').evaluate((row) => {
      const field = row.querySelector('input')
      const said = row.querySelector('[role="status"]')
      const again = row.querySelector('button')
      if (!field || !said || !again) {
        return null
      }
      const within = (inner: DOMRect, outer: DOMRect): boolean =>
        inner.left >= outer.left - 0.5 &&
        inner.right <= outer.right + 0.5 &&
        inner.top >= outer.top - 0.5 &&
        inner.bottom <= outer.bottom + 0.5
      // Every line its words take, wherever they run, not only the part its box shows.
      const words = document.createRange()
      words.selectNodeContents(said)
      const placeholder = document.createElement('span')
      placeholder.style.font = getComputedStyle(field).font
      placeholder.style.whiteSpace = 'nowrap'
      placeholder.style.position = 'absolute'
      placeholder.textContent = field.placeholder
      document.body.append(placeholder)
      const placeholderWidth = placeholder.getBoundingClientRect().width
      placeholder.remove()
      const shown = said.getBoundingClientRect()
      const place = row.getBoundingClientRect()
      return {
        wordsShown: [...words.getClientRects()].every(
          (line) => within(line, shown) && within(line, place)
        ),
        retryShown: within(again.getBoundingClientRect(), place),
        placeholderWhole: field.getBoundingClientRect().width >= placeholderWidth - 0.5
      }
    })
    expect(fit).toEqual({ wordsShown: true, retryShown: true, placeholderWhole: true })
    await expect(popup.getByRole('button', { name: words('emptyState.retry') })).toHaveCount(1)
    await expect(popup.getByRole('option', { name: /handbook/ })).toBeEnabled()
  })
}

const MICROPHONE_DENIED =
  'Microphone access is blocked. Grant it in your system settings, then try again.'

for (const theme of FIXTURE_THEMES) {
  test(`the microphone says a refused permission where its request stood in the ${theme} theme`, async ({
    page
  }, info) => {
    const logged: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().startsWith('[voice]')) {
        logged.push(message.text())
      }
    })
    const section = page.locator('[data-page]')
    await openDesktop(page, 'settings/settings-failed-answers:microphoneDenied', theme)
    await page.locator('[data-open-page]').click()
    const allow = section.getByRole('button', { name: 'Allow access' })
    await expect(allow).toBeVisible()
    const asked = await deferApi(page, 'developerPermissions.request')
    await allow.click()
    await asked.untilCalled()
    await measureAsync(info, `${theme} microphone denied`, page, ANCHORS, asked.release, {
      rendered: () => expect(section.getByRole('alert')).toHaveText(MICROPHONE_DENIED)
    })
    // Asked again from where it stood; the log has what the system answered and nothing more.
    await expect(allow).toBeVisible()
    await expect.poll(() => logged).toEqual(['[voice] microphone access was not granted denied'])
  })
}
