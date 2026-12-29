// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import * as hosts from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { fixtureCos as cos } from '@/component-fixtures/fixture-bot-panel'
import type { NamedGoal } from '../../../../shared/bots/bot-goal-views'
import type { GoalSuggestion } from '../../../../shared/bots/bot-goals'
import {
  flakyProposal,
  goalsNow,
  sampleGoalResults,
  sampleGoals,
  sampleSuggestion
} from '../bots/goals/bot-goals.test-fixture'
import { NativeChatGoalConfirmCard } from './NativeChatGoalConfirmCard'
import { NativeChatGoalDigestCard } from './NativeChatGoalDigestCard'
import {
  BOT_GROUP_TIMELINE_GUTTER_CLASS,
  BOT_GROUP_TRANSCRIPT_COLUMN_CLASS,
  nativeChatTranscriptOuterClass
} from './appearance/native-chat-appearance-style'
import { GOAL_CARD_SCALE_CLASS } from './native-chat-goal-card-type'

const at = { timestamp: null, fallback: 'The host’s line' }
const confirm = { botId: cos.id, suggestionId: 's', title: 'Triage new issues' }
const digest = {
  botId: cos.id,
  digestId: 'd1',
  proposals: [
    { id: flakyProposal.id, title: flakyProposal.title },
    { id: 'gone', title: 'One its host no longer keeps' }
  ],
  handled: ['Rerun the nightly build'],
  handledCount: 1
}

let state: GoalSuggestion['state'] = 'open'
let namedGoals: NamedGoal[] = []

beforeEach(() => {
  state = 'open'
  namedGoals = []
  vi.spyOn(catalog, 'useBots').mockReturnValue([cos])
  vi.spyOn(hosts, 'callBotRpc').mockImplementation(async (_bot, method) =>
    method === 'bots.goals.list'
      ? {
          ...sampleGoals,
          named: [sampleSuggestion({ id: 's', title: confirm.title, state, resolvedAt: goalsNow })],
          namedGoals
        }
      : (sampleGoalResults[method] ?? {})
  )
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const show = (card: React.JSX.Element) => render(<TooltipProvider>{card}</TooltipProvider>)

it('starts a goal only on the owner’s yes', async () => {
  show(<NativeChatGoalConfirmCard card={confirm} {...at} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Start goal' }))
  expect(hosts.callBotRpc).toHaveBeenCalledWith(cos, 'bots.goals.confirm', {
    botId: cos.id,
    suggestionId: 's'
  })
})

it('shows an answer given elsewhere instead of asking again', async () => {
  state = 'enabled'
  show(<NativeChatGoalConfirmCard card={confirm} {...at} />)
  expect(await screen.findByText('On')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Start goal' })).toBeNull()
})

it.each([
  ['active', 'On'],
  ['paused', 'Paused'],
  ['archived', 'Ended']
] as const)('shows the goal it started as it stands: %s', async (status, label) => {
  state = 'enabled'
  namedGoals = [{ suggestionId: 's', id: 'g', title: 'Renamed since', status }]
  show(<NativeChatGoalConfirmCard card={confirm} {...at} />)
  expect(await screen.findByText(label)).toBeTruthy()
  expect(screen.getByText('Renamed since')).toBeTruthy()
  expect(screen.queryByText(confirm.title)).toBeNull()
  expect(screen.queryByText(/^Since /) === null).toBe(status === 'archived')
})

it('answers a digest’s proposals in place', async () => {
  show(<NativeChatGoalDigestCard card={digest} {...at} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }))
  expect(hosts.callBotRpc).toHaveBeenCalledWith(cos, 'bots.proposals.respond', {
    botId: cos.id,
    proposalId: flakyProposal.id,
    response: 'not_now'
  })
  expect(screen.getByText('One its host no longer keeps')).toBeTruthy()
  expect(screen.getByText(/Rerun the nightly build/)).toBeTruthy()
})

it('lays a digest on one surface that reaches out by exactly its own padding', async () => {
  show(<NativeChatGoalDigestCard card={digest} {...at} />)
  await screen.findByRole('button', { name: 'Go ahead' })
  const card = screen.getByRole('group', { name: 'From your goals' })
  // The same length out and in, so its text starts where the chat's does; none where no column says.
  expect(card.className).toContain('mx-[calc(-1*var(--chat-card-bleed,0px))]')
  expect(card.className).toContain('px-[var(--chat-card-bleed,15px)]')
  expect(card.className).not.toMatch(/(^|\s)(border|ring|shadow)/)
  // One surface: hairlines part its proposals, and nothing inside paints a slab of its own.
  expect(card.querySelector('.divide-y')?.children).toHaveLength(3)
  expect(card.querySelector('[class*="bg-foreground/"], [class*="bg-muted"]')).toBeNull()
})

it('reaches out no further than each transcript has room for', () => {
  const bleed = (classes: string): string | undefined =>
    /\[--chat-card-bleed:([^\]]+)\]/.exec(classes)?.[1]
  expect(bleed(nativeChatTranscriptOuterClass(false))).toBe('15px')
  expect(bleed(nativeChatTranscriptOuterClass(false, true))).toBe('15px')
  // Beside the timeline: what the pane leaves next to the text, less the marks' own strip.
  expect(bleed(nativeChatTranscriptOuterClass(true))).toBe(
    'clamp(5px,calc((100cqi_-_100%)/2_-_39px),15px)'
  )
  // A group's column clips at its own edge.
  expect(bleed(BOT_GROUP_TRANSCRIPT_COLUMN_CLASS)).toBe('5px')
})

it('keeps a group’s card clear of the timeline’s marks at every text size', () => {
  // One gutter, never under 44px however small the text, and the reach taken from that same gutter.
  expect(BOT_GROUP_TIMELINE_GUTTER_CLASS.split(' ')).toEqual([
    '[--timeline-gutter:max(44px,calc(var(--spacing)*11))]',
    'px-(--timeline-gutter)',
    '[--chat-card-bleed:min(15px,calc(var(--timeline-gutter)_-_39px))]'
  ])
  // Merged onto the group's column, both of its own values give way.
  const merged = cn(BOT_GROUP_TRANSCRIPT_COLUMN_CLASS, BOT_GROUP_TIMELINE_GUTTER_CLASS)
  expect(merged).not.toContain('[--chat-card-bleed:5px]')
  expect(merged.match(/\[--chat-card-bleed:/g)).toHaveLength(1)
})

it('keeps Open goals and its focus ring inside a group chat’s clipped edge', async () => {
  show(<NativeChatGoalDigestCard card={digest} {...at} />)
  const { className } = await screen.findByRole('button', { name: 'Open goals' })
  // Out by its own padding or by all the card has, whichever is less: 5px in a group, never 8.
  expect(className.match(/-mr-\S+/g)).toEqual([
    '-mr-[min(calc(var(--spacing)*2),var(--chat-card-bleed,15px))]'
  ])
  // Its edge may be the clip itself, so the ring is drawn inside it.
  expect(className).toContain('focus-visible:ring-inset')
  expect(className).not.toContain('focus-visible:ring-[3px]')
})

it('sizes its titles from the chat’s text size, and matches the panel at the default one', async () => {
  show(<NativeChatGoalDigestCard card={digest} {...at} />)
  await screen.findByRole('button', { name: 'Go ahead' })
  const card = screen.getByRole('group', { name: 'From your goals' })
  expect(card.className).toContain(GOAL_CARD_SCALE_CLASS)
  expect(card.innerHTML).not.toMatch(/text-\[1\d/)
  const [, base, over, under] =
    /var\(--chat-font-size,([\d.]+)rem\)\*([\d.]+)\/([\d.]+)/.exec(GOAL_CARD_SCALE_CLASS) ?? []
  const css = readFileSync(join(import.meta.dirname, '../../assets/main.css'), 'utf8')
  const panel = /--text-settings-body:\s*([\d.]+)(px|rem)/.exec(css)
  const panelPx = Number(panel?.[1]) * (panel?.[2] === 'rem' ? 16 : 1)
  expect((Number(base) * 16 * Number(over)) / Number(under)).toBeCloseTo(panelPx, 5)
})

it('shows the host’s line for a bot this window doesn’t list', () => {
  vi.spyOn(catalog, 'useBots').mockReturnValue([])
  show(<NativeChatGoalDigestCard card={digest} {...at} />)
  expect(screen.getByText('The host’s line')).toBeTruthy()
})
