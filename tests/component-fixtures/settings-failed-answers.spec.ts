// Settings sections keep their exact place when a read is refused, as settings-async.spec.ts checks when it
// answers: a first read that fails stands where its placeholder stood, with one way to try again, and a
// refresh that fails keeps what is on screen and says so the way that place says notices.
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  FIXTURE_THEMES,
  measureAsync,
  measureGrowth,
  openDesktop,
  recordAsync,
  type FixtureTheme
} from './click-geometry'
import { deferApi } from './deferred-api'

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
    answered: 'build@example.test'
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

/** Holds every one of these calls until `refuse` fails them all at once; later calls run for real. */
async function refuseApi(page: Page, calls: readonly string[]) {
  const handle = await page.evaluateHandle((wanted) => {
    let refused = false
    const held: ((error: Error) => void)[] = []
    const byPath = new Map<string, Set<string> | null>()
    for (const call of wanted) {
      const [path, method] = call.split(':')
      const methods = byPath.has(path) ? byPath.get(path) : new Set<string>()
      byPath.set(path, method && methods ? methods.add(method) : null)
    }
    for (const [path, methods] of byPath) {
      const keys = path.split('.')
      const name = keys.pop() ?? ''
      const owner = keys.reduce<object>((target, key) => Reflect.get(target, key), window.api)
      const original: unknown = Reflect.get(owner, name)
      if (typeof original !== 'function') {
        throw new Error(`window.api.${path} is not a method`)
      }
      const holds = (args: unknown[]): boolean => {
        const request: unknown = args[0]
        const method =
          typeof request === 'object' && request !== null ? Reflect.get(request, 'method') : null
        return methods === null || methods.has(String(method))
      }
      Reflect.set(owner, name, (...args: unknown[]) =>
        refused || !holds(args)
          ? Reflect.apply(original, owner, args)
          : new Promise((_resolve, reject) => {
              held.push(reject)
            })
      )
    }
    return {
      heldCalls: () => held.length,
      refuse: () => {
        refused = true
        held.splice(0).forEach((reject) => reject(new Error('service busy')))
      }
    }
  }, calls)
  return {
    untilCalled: () =>
      expect
        .poll(() => handle.evaluate((held) => held.heldCalls()), {
          message: `${calls.join(', ')} is called`
        })
        .toBeGreaterThanOrEqual(calls.length),
    refuse: () => handle.evaluate((held) => held.refuse())
  }
}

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

/** A Settings group's width at the app's narrowest window, where the longer sentence takes two lines. */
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
