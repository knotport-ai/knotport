// @vitest-environment happy-dom
// What the Goals tab and its line say waits, through the real panel over a host whose goals change, whose
// reads fail, and which answers each read once.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  BotPanelFrame,
  botPanelPage,
  fixtureCos as cos,
  stubBotPanel
} from '@/component-fixtures/fixture-bot-panel'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotActivity } from '../../../../../shared/bots/bot-activity-model'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import * as capability from '../bot-host-capability'
import { showBotPanelView } from '../use-bot-panel-memory'
import { goalsNow, goalsWaiting, sampleGoalResults } from './bot-goals.test-fixture'

const noActivity: BotActivity = {
  workers: [],
  inProgress: [],
  completed: [],
  automations: [],
  waits: []
}

type HostState = {
  /** Proposals waiting, by bot, as each of the two reads answers it. */
  listed: Map<string, number>
  summarized: Map<string, number>
  /** The goals read: answered, refused, or never answered. */
  goals: 'answers' | 'fails' | 'hangs'
  goalReads: number
  /** It had no goal yet when they were last read. */
  noneListed?: boolean
}

/** A bot no test has read yet, so nothing of it is kept from another. */
let made = 0
let countedAt = 0
const freshBot = (rest: Partial<Bot> = {}): Bot => {
  made += 1
  return { ...cos, id: `bot-${made}`, folderWorkspaceId: `fw-${made}`, ...rest }
}

function host(bots: readonly Bot[], waiting: number, needsYou = 0) {
  const state: HostState = {
    listed: new Map(bots.map(({ id }) => [id, waiting])),
    summarized: new Map(bots.map(({ id }) => [id, waiting])),
    goals: 'answers',
    goalReads: 0
  }
  stubBotPanel(noActivity, bots[0], [], [], sampleGoalResults)()
  const runtime = window.api.runtime
  const fallback = runtime.call
  Reflect.set(window.api, 'runtime', {
    ...runtime,
    call: async (request: Parameters<typeof fallback>[0]) => {
      const params: unknown = request.params
      const botId =
        params && typeof params === 'object' && 'botId' in params ? String(params.botId) : ''
      if (request.method === 'bots.activity') {
        const proposals = state.summarized.get(botId) ?? 0
        const goals = { active: 3, proposals, newestProposalAt: goalsNow, suggestions: 0 }
        return { ok: true, result: { activity: { ...noActivity, goals } } }
      }
      if (request.method !== 'bots.goals.list') {
        return fallback(request)
      }
      state.goalReads += 1
      if (state.goals === 'hangs') {
        return new Promise(() => {})
      }
      return state.goals === 'fails'
        ? { ok: false, error: { code: 'runtime_error', message: 'goals unreadable' } }
        : {
            ok: true,
            result: {
              ...goalsWaiting(state.listed.get(botId) ?? 0),
              ...(state.noneListed ? { goals: [] } : {})
            }
          }
    }
  })
  const need = (count: number): void =>
    publishBots(bots, {
      threadReplies: false,
      webhooks: undefined,
      needsYou: Object.fromEntries(bots.map(({ id }) => [id, count])),
      needsYouAt: (countedAt += 1)
    })
  need(needsYou)
  const page = botPanelPage(true, null)
  const show = (bot: Bot): void => {
    const key = folderWorkspaceKey(bot.folderWorkspaceId)
    useAppStore.setState({ activeWorktreeId: key, activeWorkspaceKey: key })
  }
  useAppStore.setState({
    ...page,
    folderWorkspaces: bots.map(({ folderWorkspaceId, name }) =>
      makeFolderWorkspace({ id: folderWorkspaceId, name })
    )
  })
  show(bots[0]!)
  const notify = (bot: Pick<Bot, 'id'>): Promise<void> =>
    act(async () =>
      emitBotsChangedWindowEvent('local', { botIds: [bot.id], kinds: ['lookAround'] })
    )
  return {
    state,
    need: (count: number) => act(async () => need(count)),
    show: (bot: Bot) => act(async () => show(bot)),
    notify,
    /** Answered, dismissed or newly put to the owner: the host says the bot's goals changed. */
    wait: (bot: Bot, count: number): Promise<void> => {
      state.listed.set(bot.id, count)
      state.summarized.set(bot.id, count)
      return notify(bot)
    }
  }
}

const panel = (): React.JSX.Element => (
  <TooltipProvider>
    <BotPanelFrame />
  </TooltipProvider>
)
const tab = (name: RegExp): HTMLElement => screen.getByRole('radio', { name })
/** The number drawn on Goals, null without one. */
const drawn = (): string | null => tab(/^Goals/).querySelector('.tabular-nums')?.textContent ?? null
const refreshFailed = (): HTMLElement | null => screen.queryByText(/^Couldn’t refresh goals\./)

beforeEach(() => {
  Reflect.set(window, 'api', { runtime: {} })
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('follows each change on Goals while Items is open, and says the same number as its line', async () => {
  const bot = freshBot()
  const { wait, need } = host([bot], 8, 2)
  render(panel())
  // Never opened: the count is there all the same.
  await waitFor(() => expect(tab(/^Goals 8 proposals waiting/)).toBeTruthy())
  expect(tab(/^Items 2 need you$/).getAttribute('aria-checked')).toBe('true')

  await wait(bot, 7)
  expect(drawn()).toBe('7')
  await wait(bot, 9)
  expect(drawn()).toBe('9')
  await wait(bot, 0)
  expect(drawn()).toBeNull()
  await need(0)
  expect(tab(/^Items/).textContent).toBe('Items')

  await wait(bot, 8)
  fireEvent.click(tab(/^Goals/))
  expect(await screen.findByText(/^8 proposals waiting · /)).toBeTruthy()
  expect(tab(/^Goals 8 proposals waiting$/).getAttribute('aria-checked')).toBe('true')
  await wait(bot, 1)
  expect(screen.getByText(/^1 proposal waiting · /)).toBeTruthy()
  expect(drawn()).toBe('1')
  await wait(bot, 0)
  expect(screen.getByText(/^Nothing waiting · /)).toBeTruthy()
  expect(drawn()).toBeNull()
})

it('says what Activity counted until the goals land', async () => {
  const bot = freshBot()
  const { state } = host([bot], 8)
  state.goals = 'hangs'
  render(panel())
  await waitFor(() => expect(drawn()).toBe('8'))
  expect(state.goalReads).toBe(1)
})

it.each([
  { before: 1, after: 0, line: /^Nothing waiting · /, number: null },
  { before: 0, after: 1, line: /^1 proposal waiting · /, number: '1' }
])(
  'says what Activity counted when the goals fail to refresh, $before to $after, until a retry lands',
  async ({ before, after, line, number }) => {
    const bot = freshBot()
    const { state, wait } = host([bot], before)
    showBotPanelView(bot.id, 'goals')
    render(panel())
    await screen.findByText(before === 1 ? /^1 proposal waiting · / : /^Nothing waiting · /)
    expect(refreshFailed()).toBeNull()

    state.goals = 'fails'
    await wait(bot, after)
    await waitFor(() => expect(screen.getByText(line)).toBeTruthy())
    expect(drawn()).toBe(number)
    // The goals themselves are the last ones read, and say so.
    expect(screen.getByText('Keep CI on main green')).toBeTruthy()
    expect(refreshFailed()).toBeTruthy()

    // The list counts again once it lands, whatever Activity still says.
    state.goals = 'answers'
    state.listed.set(bot.id, 4)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
    await waitFor(() => expect(screen.getByText(/^4 proposals waiting · /)).toBeTruthy())
    expect(drawn()).toBe('4')
    expect(refreshFailed()).toBeNull()
  }
)

it('has a line for a proposal of a goal the last read did not have', async () => {
  const bot = freshBot()
  const { state, wait } = host([bot], 0)
  state.noneListed = true
  showBotPanelView(bot.id, 'goals')
  render(panel())
  await waitFor(() => expect(state.goalReads).toBe(1))
  state.goals = 'fails'
  await wait(bot, 1)
  await waitFor(() => expect(screen.getByText(/^1 proposal waiting · /)).toBeTruthy())
  expect(drawn()).toBe('1')
})

it('reads the goals once for the tabs and the list, on one timer', async () => {
  vi.useFakeTimers()
  const bot = freshBot({
    handedPairedWorkspaces: [{ environmentId: 'paired', worktreeId: 'w1' }]
  })
  const { state, notify } = host([bot], 8)
  const pass = (ms: number): Promise<void> =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  const shown = render(panel())
  await pass(0)
  expect(state.goalReads).toBe(1)

  await pass(5_000)
  fireEvent.click(tab(/^Goals/))
  await pass(0)
  expect(screen.getByText(/^8 proposals waiting · /)).toBeTruthy()
  expect(state.goalReads).toBe(1)
  // Fifteen seconds after the panel opened, and not again fifteen after the switch.
  await pass(10_000)
  expect(state.goalReads).toBe(2)
  await pass(5_000)
  expect(state.goalReads).toBe(2)
  // The gap then doubles.
  await pass(25_000)
  expect(state.goalReads).toBe(3)

  await notify(bot)
  await pass(0)
  expect(state.goalReads).toBe(4)
  await notify({ id: 'bot-elsewhere' })
  await pass(0)
  expect(state.goalReads).toBe(4)

  shown.unmount()
  await notify(bot)
  await pass(600_000)
  expect(state.goalReads).toBe(4)
})

it('reads no goals from a host that keeps none', async () => {
  vi.spyOn(capability, 'botHostTakes').mockReturnValue(false)
  const { state } = host([freshBot()], 8)
  render(panel())
  await screen.findByText('Automations')
  expect(screen.queryByRole('radio', { name: /^Goals/ })).toBeNull()
  expect(state.goalReads).toBe(0)
})

it('never carries one bot’s count to another', async () => {
  const [first, second] = [freshBot({ name: 'First' }), freshBot({ name: 'Second' })]
  const { state, show } = host([first, second], 8)
  state.listed.set(second.id, 0)
  state.summarized.set(second.id, 0)
  render(panel())
  await waitFor(() => expect(drawn()).toBe('8'))
  state.goals = 'hangs'
  await show(second)
  expect(drawn()).toBeNull()
  await show(first)
  expect(drawn()).toBe('8')
})

it('counts what changed while the panel was closed', async () => {
  const bot = freshBot()
  const { state } = host([bot], 8)
  const first = render(panel())
  await waitFor(() => expect(drawn()).toBe('8'))
  first.unmount()
  state.listed.set(bot.id, 5)
  render(panel())
  await waitFor(() => expect(drawn()).toBe('5'))
})
