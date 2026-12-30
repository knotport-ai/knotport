// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import { setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { noteBotHostCameBack } from '@/lib/bot-host-link-read'
import * as hosts from '@/lib/bot-hosts'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGoalsRead, GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { goalsNow, sampleGoals, sampleProposal } from '../../bots/goals/bot-goals.test-fixture'
import * as itemOpen from '../../bots/items/bot-item-open'
import { NativeChatGoalRollupCard } from './NativeChatGoalRollupCard'
import {
  apiBot,
  docsBot,
  releaseBot,
  rollupBots,
  rollupCard,
  standingIn,
  superagent
} from './goal-rollup.test-fixture'

const at = { timestamp: null, fallback: 'The host’s line' }
const LATER = goalsNow + 15 * 3_600_000

let changes: Record<string, Partial<GoalProposalView>> = {}
/** What the host does with an answer; null refuses it. */
let onAnswer: (params: Record<string, unknown>) => typeof changes | null = () => ({})
/** The bots whose proposals can't be read just now. */
let unreadable: string[] = []
/** The ones their host no longer keeps, and the ones its answer leaves out without saying so. */
let gone: string[] = []
let leftOut: string[] = []
/** Holds every read back until it settles. */
let reading: Promise<void> = Promise.resolve()
let goals: BotGoalsRead = sampleGoals
const answers: [method: string, params: unknown][] = []

const ownerOf = new Map(
  [...rollupCard.rows, ...rollupCard.more, ...rollupCard.filtered].flatMap((row) =>
    [row, ...(row.also ?? [])].map(({ id, botId }) => [id, botId])
  )
)

beforeEach(() => {
  changes = {}
  unreadable = []
  gone = []
  leftOut = []
  reading = Promise.resolve()
  goals = sampleGoals
  answers.length = 0
  onAnswer = () => ({})
  vi.spyOn(catalog, 'useBots').mockReturnValue(rollupBots)
  vi.spyOn(hosts, 'callBotRpc').mockImplementation(async (_bot, method, params) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the cards send only object params that name the bot.
    const asked = params as { botId: string; ids?: string[] } & Record<string, unknown>
    if (method === 'bots.proposals.list') {
      const refused = unreadable.includes(asked.botId)
      await reading
      if (refused) {
        throw new Error('No answer')
      }
      return {
        proposals: standingIn(changes).filter(
          ({ id }) =>
            asked.ids?.includes(id) &&
            ownerOf.get(id) === asked.botId &&
            ![...gone, ...leftOut].includes(id)
        ),
        missing: gone.filter((id) => asked.ids?.includes(id))
      }
    }
    if (method === 'bots.goals.list') {
      return goals
    }
    answers.push([method, params])
    const next = onAnswer(asked)
    if (next === null) {
      throw new Error('Refused')
    }
    changes = { ...changes, ...next }
    return {}
  })
})

const hostIs = (state: 'live' | 'offline'): void =>
  act(() => void setBotHostListing({ hosts: [{ hostId: 'local', state }], updateNeeded: [] }))

afterEach(() => {
  cleanup()
  hostIs('live')
  vi.restoreAllMocks()
})

const show = (card: React.JSX.Element) => render(<TooltipProvider>{card}</TooltipProvider>)
const hostSays = (next: typeof changes, botIds?: string[]): void => {
  changes = { ...changes, ...next }
  act(() =>
    emitBotsChangedWindowEvent('local', { kinds: ['lookAround'], ...(botIds ? { botIds } : {}) })
  )
}
const row = async (title: string): Promise<ReturnType<typeof within>> => {
  const article = await screen.findByRole('article', { name: title })
  await within(article).findByRole('button', { name: 'Go ahead' })
  return within(article)
}
const press = (inside: ReturnType<typeof within>, name: string): void => {
  fireEvent.click(inside.getByRole('button', { name }))
}
const openMenu = (inside: ReturnType<typeof within>): void => {
  fireEvent.keyDown(inside.getByRole('button', { name: 'More' }), { key: 'Enter' })
}

/** Each answer names the card it was given on: the host takes it only while that one has the proposal. */
const HERE = { rollupId: rollupCard.rollupId }

it('lists five, with whose each is, and keeps the rest folded', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const first = await row('Draft a reply about the export limit')
  expect(first.getByText('Support')).toBeTruthy()
  expect(first.getByRole('link', { name: 'api#318' })).toBeTruthy()
  expect(screen.getByText('11 from 4 bots')).toBeTruthy()
  expect(screen.getAllByRole('article')).toHaveLength(5)
  fireEvent.click(screen.getByRole('button', { name: '2 more' }))
  expect(screen.getAllByRole('article')).toHaveLength(7)
  expect(screen.queryByText('Correct a typo on the pricing page')).toBeNull()
})

it('says why each filtered one was put aside, and Show brings it back with its answers', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  fireEvent.click(await screen.findByRole('button', { name: '3 filtered' }))
  expect(screen.getByText('Little to go on')).toBeTruthy()
  expect(screen.queryByRole('article', { name: 'Correct a typo on the pricing page' })).toBeNull()
  fireEvent.click(screen.getAllByRole('button', { name: 'Show' })[1]!)
  press(await row('Correct a typo on the pricing page'), 'Go ahead')
  expect(answers).toEqual([
    [
      'bots.proposals.respond',
      { botId: docsBot.id, proposalId: 'typo', response: 'accept', ...HERE }
    ]
  ])
})

it('answers the bot that made it, then shows that it started and where', async () => {
  const opened = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
  const home = vi.spyOn(catalog, 'openBotHomeTab').mockResolvedValue(true)
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  press(await row('Look into the slow orders query'), 'Go ahead')
  expect(answers).toEqual([
    [
      'bots.proposals.respond',
      { botId: apiBot.id, proposalId: 'slow', response: 'accept', ...HERE }
    ]
  ])
  hostSays({ slow: { state: 'accepted', itemUid: 'item-slow' } }, [apiBot.id])
  const settled = within(screen.getByRole('article', { name: 'Look into the slow orders query' }))
  expect(await settled.findByText('Started')).toBeTruthy()
  expect(settled.queryByRole('button', { name: 'Go ahead' })).toBeNull()
  press(settled, 'Open')
  await waitFor(() => expect(opened).toHaveBeenCalledWith(apiBot, 'item-slow'))
  expect(home).toHaveBeenCalledWith(apiBot)
})

it('names the bot that starts on it where that is another than the one that proposed it', async () => {
  const opened = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
  const home = vi.spyOn(catalog, 'openBotHomeTab').mockResolvedValue(true)
  const [slow] = rollupCard.rows.slice(-1)
  const assignee = { botId: docsBot.id, botName: docsBot.name }
  changes = { slow: { assigneeBotId: docsBot.id } }
  show(
    <NativeChatGoalRollupCard
      card={{ ...rollupCard, rows: [{ ...slow!, assignee }], more: [] }}
      {...at}
    />
  )
  const query = await row('Look into the slow orders query')
  expect(query.getByText('API')).toBeTruthy()
  expect(query.getByText(/· This computer only · Docs starts on it$/)).toBeTruthy()
  press(query, 'Go ahead')
  // The answer is to whoever asked; the work, and the way to it, is with the bot it names.
  expect(answers).toMatchObject([['bots.proposals.respond', { botId: apiBot.id }]])
  hostSays({ slow: { ...changes.slow, state: 'accepted', itemUid: 'item-slow' } }, [apiBot.id])
  expect(await query.findByText('Started')).toBeTruthy()
  press(query, 'Open')
  await waitFor(() => expect(opened).toHaveBeenCalledWith(docsBot, 'item-slow'))
  expect(home).toHaveBeenCalledWith(docsBot)
})

it('leads to the item that already covers one, whichever bot has it', async () => {
  const opened = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
  vi.spyOn(catalog, 'openBotHomeTab').mockResolvedValue(true)
  const coveredBy = { itemUid: 'item-elsewhere', botId: releaseBot.id }
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const slow = await row('Look into the slow orders query')
  hostSays({ slow: { state: 'withdrawn', coveredBy } }, [apiBot.id])
  expect(await slow.findByText('Already open')).toBeTruthy()
  expect(slow.queryByRole('button', { name: 'Go ahead' })).toBeNull()
  // It started nothing here, so it says of nobody that they will.
  expect(slow.queryByText(/starts on it/)).toBeNull()
  press(slow, 'Open')
  await waitFor(() => expect(opened).toHaveBeenCalledWith(releaseBot, 'item-elsewhere'))
})

it('puts one off in its briefing, which has no item to snooze', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const notes = await row('Gather the notes for version 2.4')
  press(notes, 'Snooze')
  expect(answers).toEqual([
    [
      'bots.proposals.snooze',
      { botId: releaseBot.id, proposalId: 'notes', until: expect.any(Number), ...HERE }
    ]
  ])
  hostSays({ notes: { snoozedUntil: LATER } })
  expect(await notes.findByText(/^Snoozed until/)).toBeTruthy()
  // It can still be decided early.
  expect(notes.getByRole('button', { name: 'Go ahead' })).toBeTruthy()
  expect(notes.queryByRole('button', { name: 'Snooze' })).toBeNull()
})

it('puts one off in its briefing though the item it came from carries it again', async () => {
  const { item } = sampleProposal({ id: 'notes', title: 'Gather the notes for version 2.4' })
  changes = { notes: { itemUid: 'item-notes', item } }
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  press(await row('Gather the notes for version 2.4'), 'Snooze')
  expect(answers).toEqual([
    [
      'bots.proposals.snooze',
      { botId: releaseBot.id, proposalId: 'notes', until: expect.any(Number), ...HERE }
    ]
  ])
})

it('lets the owner give a shared one to the other bot before anything starts', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const shared = await row('Fix the retry loop in the sync job')
  expect(
    shared.getByText('Answered together: Stop the sync job from retrying forever · Release')
  ).toBeTruthy()
  openMenu(shared)
  fireEvent.click(screen.getByRole('menuitem', { name: /^Give it to Release/ }))
  expect(answers).toEqual([])
  press(await row('Stop the sync job from retrying forever'), 'Go ahead')
  expect(answers).toEqual([
    [
      'bots.proposals.respond',
      {
        botId: releaseBot.id,
        proposalId: 'retry-release',
        response: 'accept',
        covers: ['retry'],
        ...HERE
      }
    ]
  ])
})

it('keeps the other bot’s when less like this was said of one', async () => {
  onAnswer = () => ({ retry: { state: 'declined' } })
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  openMenu(await row('Fix the retry loop in the sync job'))
  fireEvent.click(screen.getByRole('menuitem', { name: /^Less like this/ }))
  expect(answers).toEqual([
    [
      'bots.proposals.respond',
      {
        botId: apiBot.id,
        proposalId: 'retry',
        response: 'less_like_this',
        covers: ['retry-release'],
        ...HERE
      }
    ]
  ])
  await act(async () => {})
  hostSays({}, [apiBot.id])
  const left = await row('Stop the sync job from retrying forever')
  expect(left.getByRole('button', { name: 'Go ahead' }).hasAttribute('disabled')).toBe(false)
  expect(left.queryByText(/^Answered together/)).toBeNull()
  expect(left.getByText('Fix the retry loop in the sync job · API · Passed')).toBeTruthy()
})

it('asks before a watching goal may draft from now on, and not one that does already', async () => {
  goals = {
    ...sampleGoals,
    goals: sampleGoals.goals.map((goal) => ({ ...goal, autonomy: 'observe' as const }))
  }
  const { unmount } = show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const choose = async (): Promise<ReturnType<typeof within>> => {
    const guide = await row('Update the setup guide for the new sign-in')
    openMenu(guide)
    fireEvent.click(screen.getByRole('menuitem', { name: /^Start & auto-draft next time/ }))
    return guide
  }
  const guide = await choose()
  expect(answers).toEqual([])
  press(guide, 'Go ahead and allow drafts')
  const drafting = {
    botId: docsBot.id,
    proposalId: 'guide',
    response: 'auto_draft_next',
    ...HERE
  }
  expect(answers).toEqual([['bots.proposals.respond', { ...drafting, allowDrafts: true }]])
  unmount()
  goals = sampleGoals
  hostSays({}, [docsBot.id])
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  await act(async () => {})
  await choose()
  expect(answers[1]).toEqual(['bots.proposals.respond', drafting])
})

it('gives the answers back when the host refuses one', async () => {
  onAnswer = () => null
  vi.spyOn(console, 'error').mockImplementation(() => {})
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const slow = await row('Look into the slow orders query')
  press(slow, 'Not now')
  await waitFor(() =>
    expect(slow.getByRole('button', { name: 'Not now' }).hasAttribute('disabled')).toBe(false)
  )
})

it('leaves one that moved to a later briefing to that card', async () => {
  changes = { slow: { rollupId: 'ru-afternoon' } }
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  expect(await screen.findByText('In a later briefing')).toBeTruthy()
  const slow = within(screen.getByRole('article', { name: 'Look into the slow orders query' }))
  expect(slow.queryByRole('button')).toBeNull()
})

it('shows the host’s line for a Superagent this window does not list', () => {
  vi.mocked(catalog.useBots).mockReturnValue([docsBot])
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  expect(screen.getByText('The host’s line')).toBeTruthy()
  expect(screen.queryByRole('article')).toBeNull()
})

it('keeps the names of a bot that is gone, with nothing to press', async () => {
  vi.mocked(catalog.useBots).mockReturnValue(rollupBots.filter((bot: Bot) => bot !== docsBot))
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  await row('Look into the slow orders query')
  const guide = within(screen.getByRole('article', { name: /setup guide/ }))
  expect(guide.getByText('Docs')).toBeTruthy()
  expect(guide.queryByRole('button', { name: 'Go ahead' })).toBeNull()
})

it('names the Superagent’s own proposals like any other bot’s', async () => {
  const own = { ...rollupCard.rows[3]!, botId: superagent.id, botName: superagent.name }
  ownerOf.set('guide', superagent.id)
  show(<NativeChatGoalRollupCard card={{ ...rollupCard, rows: [own] }} {...at} />)
  expect((await row('Update the setup guide for the new sign-in')).getByText('Maple')).toBeTruthy()
  ownerOf.set('guide', docsBot.id)
})

it('says what a yes would do, in the bot’s own words, and what else the answer goes to', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const shared = await row('Fix the retry loop in the sync job')
  expect(
    shared.getByText(/^Will do: Stop retrying a page after three tries, add a test/)
  ).toBeTruthy()
  press(shared, 'Snooze')
  expect(answers).toEqual([
    [
      'bots.proposals.snooze',
      {
        botId: apiBot.id,
        proposalId: 'retry',
        until: expect.any(Number),
        covers: ['retry-release'],
        ...HERE
      }
    ]
  ])
  // Its title says all of this one.
  expect((await row('Gather the notes for version 2.4')).queryByText(/^Will do/)).toBeNull()
})

it('says Starting until the item is there, then Started with the way to it', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  await row('Look into the slow orders query')
  const slow = within(screen.getByRole('article', { name: 'Look into the slow orders query' }))
  hostSays({ slow: { state: 'accepted', itemUid: 'item-slow', start: 'starting' } }, [apiBot.id])
  expect(await slow.findByText('Starting…')).toBeTruthy()
  expect(slow.queryByText('Started')).toBeNull()
  expect(slow.queryByRole('button')).toBeNull()
  hostSays({ slow: { state: 'accepted', itemUid: 'item-slow', start: 'failed' } }, [apiBot.id])
  expect(await slow.findByText('Could not start yet, trying again')).toBeTruthy()
  expect(slow.queryByRole('button')).toBeNull()
  hostSays({ slow: { state: 'accepted', itemUid: 'item-slow', start: undefined } }, [apiBot.id])
  expect(await slow.findByText('Started')).toBeTruthy()
  expect(slow.getByRole('button', { name: 'Open' })).toBeTruthy()
})

it('answers nothing on a read that failed, and does once it reads again', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const slow = await row('Look into the slow orders query')
  unreadable = [apiBot.id]
  hostSays({}, [apiBot.id])
  expect(await screen.findByText('Could not check how these stand now.')).toBeTruthy()
  press(slow, 'Go ahead')
  expect(answers).toEqual([])
  expect(slow.getByRole('button', { name: 'Go ahead' }).hasAttribute('disabled')).toBe(true)
  // Another bot's were read, and stay as they were.
  const notes = await row('Gather the notes for version 2.4')
  expect(notes.getByRole('button', { name: 'Go ahead' }).hasAttribute('disabled')).toBe(false)
  unreadable = []
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() =>
    expect(slow.getByRole('button', { name: 'Go ahead' }).hasAttribute('disabled')).toBe(false)
  )
  expect(screen.queryByText('Could not check how these stand now.')).toBeNull()
})

it('holds a shared one back while either bot’s could not be read', async () => {
  unreadable = [releaseBot.id]
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const shared = await row('Fix the retry loop in the sync job')
  expect(shared.getByText(/^Answered together/)).toBeTruthy()
  await screen.findByText('Could not check how these stand now.')
  press(shared, 'Go ahead')
  press(shared, 'Not now')
  expect(answers).toEqual([])
})

it('answers nothing while its computer is offline, and reads again once it is back', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const slow = await row('Look into the slow orders query')
  hostIs('offline')
  expect(screen.getByText('Maple’s computer is offline')).toBeTruthy()
  press(slow, 'Go ahead')
  expect(answers).toEqual([])
  changes = { slow: { state: 'declined' } }
  hostIs('live')
  expect(await slow.findByText('Passed')).toBeTruthy()
})

it('answers nothing once its computer is back until each bot was read again', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const slow = await row('Look into the slow orders query')
  let answer = (): void => {}
  reading = new Promise((resolve) => (answer = resolve))
  // Its events stopped and came back while it stayed listed, so it never showed as offline.
  act(() => {
    noteBotHostCameBack('local')
  })
  const goAhead = slow.getByRole('button', { name: 'Go ahead' })
  expect(goAhead.hasAttribute('disabled')).toBe(true)
  press(slow, 'Go ahead')
  expect(answers).toEqual([])
  // Still on its way, so nothing is said to have failed.
  expect(screen.queryByText('Could not check how these stand now.')).toBeNull()
  await act(async () => answer())
  await waitFor(() => expect(goAhead.hasAttribute('disabled')).toBe(false))
})

it('answers nothing on what was asked before its computer went away', async () => {
  let answer = (): void => {}
  reading = new Promise((resolve) => (answer = resolve))
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  // The first read is still out when the connection breaks, and the next one fails.
  unreadable = [apiBot.id, docsBot.id, releaseBot.id, 'bot-support']
  const sent = reading
  reading = Promise.resolve()
  act(() => {
    noteBotHostCameBack('local')
  })
  expect(await screen.findByText('Could not check how these stand now.')).toBeTruthy()
  await act(async () => {
    answer()
    await sent
  })
  expect(screen.queryByRole('button', { name: 'Go ahead' })).toBeNull()
})

it('says that one is gone, and answers for what is left of a shared one', async () => {
  gone = ['retry', 'slow']
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const left = await row('Stop the sync job from retrying forever')
  expect(left.getByRole('button', { name: 'Go ahead' }).hasAttribute('disabled')).toBe(false)
  expect(left.queryByText(/^Answered together/)).toBeNull()
  const slow = within(screen.getByRole('article', { name: 'Look into the slow orders query' }))
  expect(slow.getByText('No longer applies')).toBeTruthy()
  expect(slow.queryByRole('button')).toBeNull()
  expect(screen.queryByText('Could not check how these stand now.')).toBeNull()
})

it('holds a shared one back while an answer left one of it out, and says so', async () => {
  leftOut = ['retry-release']
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const shared = await row('Fix the retry loop in the sync job')
  expect(await screen.findByText('Could not check how these stand now.')).toBeTruthy()
  expect(shared.getByText(/^Answered together/)).toBeTruthy()
  expect(shared.getByRole('button', { name: 'Go ahead' }).hasAttribute('disabled')).toBe(true)
  press(shared, 'Go ahead')
  expect(answers).toEqual([])
})

it('answers none that went back to its bot’s own chat, nor names it as answered together', async () => {
  const back = { rollupId: null, mergedInto: null }
  changes = { slow: back, 'retry-release': back }
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const shared = await row('Fix the retry loop in the sync job')
  expect(shared.queryByText(/^Answered together/)).toBeNull()
  expect(
    shared.getByText(
      'Stop the sync job from retrying forever · Release · Waiting in Release’s chat'
    )
  ).toBeTruthy()
  const slow = within(screen.getByRole('article', { name: 'Look into the slow orders query' }))
  expect(slow.getByText('Waiting in API’s chat')).toBeTruthy()
  expect(slow.queryByRole('button')).toBeNull()
  press(shared, 'Go ahead')
  expect(answers).toEqual([
    [
      'bots.proposals.respond',
      { botId: apiBot.id, proposalId: 'retry', response: 'accept', ...HERE }
    ]
  ])
})

it('can be answered again when what its answer would have reached had started already', async () => {
  onAnswer = () => ({})
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const shared = await row('Fix the retry loop in the sync job')
  press(shared, 'Go ahead')
  // The host started nothing: the other bot's had started elsewhere, as its change says.
  hostSays({ 'retry-release': { state: 'accepted', itemUid: 'item-sync' } }, [releaseBot.id])
  await waitFor(() =>
    expect(shared.getByRole('button', { name: 'Go ahead' }).hasAttribute('disabled')).toBe(false)
  )
  expect(
    shared.getByText('Stop the sync job from retrying forever · Release · Started')
  ).toBeTruthy()
})

it('sends one answer for two presses in a row', async () => {
  show(<NativeChatGoalRollupCard card={rollupCard} {...at} />)
  const accept = (await row('Look into the slow orders query')).getByRole('button', {
    name: 'Go ahead'
  })
  act(() => {
    accept.click()
    accept.click()
  })
  expect(answers).toHaveLength(1)
})
