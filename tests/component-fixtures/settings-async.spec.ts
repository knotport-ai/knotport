// Settings sections keep their exact place when late answers land: on the first visit, where
// placeholders stand in for them, on every return, which opens on what was last shown, and through a
// refresh, which keeps that on screen. With nothing remembered from an earlier launch, a list of unknown
// length may still grow, but only downwards and never after shrinking.
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  FIXTURE_THEMES,
  measure,
  measureAsync,
  measureGrowth,
  openDesktop,
  type FixtureTheme
} from './click-geometry'
import { deferApi } from './deferred-api'

/** Sections with their fixtures in the accounts file. */
const ACCOUNT_SECTIONS = ['accounts', 'signIns', 'managed', 'devices']

type Section = {
  /** The `window.api` calls that fill the section. */
  calls: readonly string[]
  /** Shown only once they have answered. */
  answered: string | ((section: Locator) => Locator)
  /** Presses that bring the late part into view after the section opens. */
  enter?: (page: Page) => Promise<void>
  /** A list as long as its answer: with nothing remembered it can only grow in place. */
  anyLength?: boolean
  /** The app itself remembers the first answer, so coming back makes no call. */
  asksOnce?: boolean
  /** The button that reads it again, and its call where it isn't one of `calls`. */
  refresh?: { button: string; call?: string }
}

const SECTIONS: Record<string, Section> = {
  accounts: {
    calls: ['claudeAccounts.list', 'codexAccounts.list'],
    answered: 'build@example.test',
    anyLength: true
  },
  signIns: {
    calls: ['copilotAccounts.getStatus', 'cursorAccounts.getStatus', 'grokAccounts.getStatus'],
    answered: 'mara-dev'
  },
  managed: {
    calls: ['runtime.call'],
    answered: 'home@example.test',
    anyLength: true,
    refresh: { button: 'Refresh accounts' }
  },
  agents: {
    calls: ['preflight.detectAgents'],
    answered: (section) => section.getByRole('button', { name: 'Codex', exact: true }),
    anyLength: true,
    asksOnce: true,
    refresh: { button: 'Refresh', call: 'preflight.refreshAgents' }
  },
  mcpServers: {
    calls: ['runtime.call'],
    answered: 'tracker.example.test/mcp',
    anyLength: true,
    refresh: { button: 'Refresh' }
  },
  devices: { calls: ['people.accountSecurity'], answered: 'Phone', anyLength: true },
  cli: {
    calls: ['cli.getInstallStatus'],
    answered: (section) => section.getByRole('switch', { disabled: false }),
    refresh: { button: 'Refresh CLI status' }
  },
  releaseChannel: { calls: ['updater.getVersion'], answered: '1.9.0' },
  serverUpdates: {
    calls: ['runtimeEnvironments.list'],
    answered: 'Up to date',
    enter: (page) => page.getByRole('button', { name: 'Servers' }).click(),
    refresh: { button: 'Check' }
  },
  stats: { calls: ['stats.getSummary'], answered: '128' },
  botSkills: { calls: ['runtime.call'], answered: 'website' },
  auditLog: {
    calls: ['runtime.call'],
    answered: 'Permitted by connector policy',
    refresh: { button: 'Refresh' }
  },
  sessions: {
    calls: ['pty.management.listSessions'],
    answered: 'project-2',
    refresh: { button: 'Refresh' }
  },
  browser: {
    calls: ['browser.identityGet', 'browser.extensionsList'],
    answered: 'Colour picker',
    anyLength: true
  },
  worktreeVisibility: {
    calls: ['settings.get'],
    answered: (section) => section.getByRole('switch').first()
  },
  quickCommands: {
    calls: ['runtimeEnvironments.call'],
    answered: 'pnpm test',
    enter: async (page) => {
      await page.getByRole('combobox', { name: 'Saved on' }).click()
      await page.getByRole('option', { name: 'Dev box' }).click()
    }
  }
}

test.use({ viewport: { width: 900, height: 1400 } })

async function defer(page: Page, calls: readonly string[]) {
  const held = await Promise.all(calls.map((call) => deferApi(page, call)))
  const each = async (step: (call: (typeof held)[number]) => Promise<unknown>) => {
    for (const call of held) {
      await step(call)
    }
  }
  return {
    untilCalled: () => each((call) => call.untilCalled()),
    release: () => Promise.all(held.map((call) => call.release())),
    untilAnswered: () => each((call) => call.untilAnswered())
  }
}

/** The section, the line under it, and its first group and row; the recorder sees every other shift. */
async function sectionAnchors(page: Page): Promise<Record<string, string>> {
  const group = '[data-page] [data-settings-group-card]'
  const row = '[data-page] [data-settings-row]'
  return {
    page: '[data-page]',
    below: '[data-below]',
    ...((await page.locator(group).count()) > 0 ? { group } : {}),
    ...((await page.locator(row).count()) > 0 ? { row } : {})
  }
}

/** One section's page, with what each test does to it. */
function sectionPage(page: Page, name: string, theme: FixtureTheme) {
  const { answered, enter } = SECTIONS[name]
  const toggle = page.locator('[data-open-page]')
  const section = page.locator('[data-page]')
  const answer =
    typeof answered === 'string' ? section.getByText(answered).first() : answered(section)
  const file = ACCOUNT_SECTIONS.includes(name) ? 'accounts' : 'pages'
  return {
    section,
    answer,
    launch: () => openDesktop(page, `settings/settings-async-${file}:${name}`, theme),
    open: async () => {
      await toggle.click()
      await enter?.(page)
    },
    leave: () => toggle.click(),
    /** Lets `held` answer and waits for the answer to show, all while the page is being recorded. */
    answerOnScreen: (held: Awaited<ReturnType<typeof defer>>) => async () => {
      await held.untilAnswered()
      await expect(answer).toBeVisible()
    }
  }
}

for (const [name, { calls, anyLength, asksOnce, refresh }] of Object.entries(SECTIONS)) {
  for (const theme of FIXTURE_THEMES) {
    test(`${name} holds still as answers land in the ${theme} theme`, async ({ page }, info) => {
      const { section, answer, launch, open, leave, answerOnScreen } = sectionPage(
        page,
        name,
        theme
      )
      // An earlier launch leaves its row counts behind for the next one's placeholders.
      await launch()
      await open()
      await expect(answer).toBeVisible()

      await launch()
      const first = await defer(page, calls)
      await open()
      await first.untilCalled()
      await expect(answer).toBeHidden()
      await measureAsync(
        info,
        `${theme} ${name} first answer`,
        page,
        await sectionAnchors(page),
        first.release,
        { rendered: answerOnScreen(first) }
      )

      // Leaving and coming back opens on the last answer, while the next one is still on its way.
      await leave()
      const again = await defer(page, calls)
      await open()
      await expect(answer).toBeVisible()
      if (!asksOnce) {
        await again.untilCalled()
      }
      await measureAsync(
        info,
        `${theme} ${name} next answer`,
        page,
        await sectionAnchors(page),
        again.release,
        { rendered: answerOnScreen(again) }
      )

      if (refresh) {
        const button = section.getByRole('button', { name: refresh.button }).first()
        await expect(button).toBeEnabled()
        const anchors = await sectionAnchors(page)
        const renewed = await defer(page, refresh.call ? [refresh.call] : calls)
        await measure(info, `${theme} ${name} refresh`, button, anchors, undefined, {
          includeRecentInput: true
        })
        await renewed.untilCalled()
        await expect(answer).toBeVisible()
        await measureAsync(info, `${theme} ${name} refreshed`, page, anchors, renewed.release, {
          rendered: answerOnScreen(renewed)
        })
      }
    })

    test(`${name} opens in place with nothing remembered in the ${theme} theme`, async ({
      page
    }, info) => {
      const { answer, launch, open, answerOnScreen } = sectionPage(page, name, theme)
      await launch()
      const first = await defer(page, calls)
      await open()
      await first.untilCalled()
      await expect(answer).toBeHidden()
      await (anyLength ? measureGrowth : measureAsync)(
        info,
        `${theme} ${name} cold start`,
        page,
        await sectionAnchors(page),
        first.release,
        { rendered: answerOnScreen(first) }
      )
    })
  }
}

for (const theme of FIXTURE_THEMES) {
  test(`usage of an account signed in elsewhere lands in place in the ${theme} theme`, async ({
    page
  }, info) => {
    const { section, launch, open, leave } = sectionPage(page, 'signIns', theme)
    const figures = (percent: number) => section.getByText(`${percent}%`, { exact: true })
    const plan = section.getByText(/^(Max|Business)$/)
    await launch()
    await open()
    await expect(section.getByText('mara-dev')).toBeVisible()
    await expect(figures(12)).toHaveCount(5)
    await expect(plan).toHaveText('Max')
    await leave()

    await page.evaluate(() => {
      document.documentElement.dataset.cliUser = 'kit'
    })
    const signIns = await defer(page, SECTIONS.signIns.calls)
    const usage = await defer(page, [
      'rateLimits.refreshCopilot',
      'rateLimits.refreshCursor',
      'rateLimits.refreshGrok'
    ])
    await open()
    await signIns.untilCalled()
    const anchors = await sectionAnchors(page)
    await measureAsync(info, `${theme} new sign-in`, page, anchors, signIns.release, {
      rendered: async () => {
        await usage.untilCalled()
        await expect(section.getByText(/^(@kit-dev|kit@example\.test)$/)).toHaveCount(3)
        await expect(figures(12)).toHaveCount(0)
        await expect(plan).toHaveCount(0)
      }
    })
    await measureAsync(info, `${theme} its usage`, page, anchors, usage.release, {
      rendered: () => expect(figures(34)).toHaveCount(5)
    })
    await expect(plan).toHaveText('Business')
  })
}
