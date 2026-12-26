// @vitest-environment happy-dom

// A Waiting item's card stands in for its move to Waiting, in time order: a comment made after the
// move, sent or still sending, reads below the card, never above it.
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import type { BotItemPendingComments } from '../../../../../shared/bots/bot-item-pending-comments'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemActivityList } from './BotItemActivityList'
import { BOT_ITEM_ACTIVITY_SLOT_ATTRIBUTE } from './use-bot-item-activity-window'

afterEach(cleanup)

const at = (hour: number, minute: number): number => new Date(2026, 11, 25, hour, minute).getTime()
const botActor = { kind: 'bot' as const, botId: fixtureCos.id, chatId: 'chat-home' }
const NOTE = 'PR #389 is open; waiting for CI to finish.'

const approved: BotItemEvent = {
  id: 'e1',
  kind: 'commented',
  actor: { kind: 'owner' },
  data: { text: 'Approve the push and an English PR, no merge.' },
  at: at(8, 2)
}
const linked: BotItemEvent = {
  id: 'e2',
  kind: 'linked',
  actor: botActor,
  data: { links: ['pr:knotport-ai/knotport#389'] },
  at: at(8, 2)
}
const movedToWait: BotItemEvent = {
  id: 'e3',
  kind: 'status',
  actor: botActor,
  data: { from: 'working', to: 'waiting', note: NOTE },
  at: at(8, 2)
}
const asked: BotItemEvent = {
  id: 'e4',
  kind: 'commented',
  actor: { kind: 'owner' },
  data: { text: 'How is it going?' },
  at: at(8, 46)
}
const waiting = makeTestBotItem(389, {
  status: 'waiting',
  wait: { text: NOTE, at: movedToWait.at }
})

const WAIT_CARD = '[role="article"][aria-label="Waiting on"]'

/** The Activity from the top: each slot's key, and `wait` for the Waiting card. */
function shownOrder(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(`[${BOT_ITEM_ACTIVITY_SLOT_ATTRIBUTE}], ${WAIT_CARD}`)
  ).flatMap((node) =>
    node.matches(WAIT_CARD)
      ? ['wait']
      : node.querySelector(WAIT_CARD)
        ? []
        : [node.getAttribute(BOT_ITEM_ACTIVITY_SLOT_ATTRIBUTE)!]
  )
}

function sending(event: BotItemEvent): BotItemPendingComments {
  return {
    shown: [
      {
        event,
        paths: [],
        after: 3,
        eventId: null,
        requestId: 'req-how',
        questionId: null,
        plain: true,
        failed: false
      }
    ],
    send: () => {},
    retry: () => {},
    discard: () => {}
  }
}

it('draws the Waiting card where the move to Waiting is, below it the owner’s newer comment', () => {
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={waiting}
        events={[approved, linked, movedToWait, asked]}
      />
    </TooltipProvider>
  )

  expect(shownOrder()).toEqual(['e1', 'e2', 'wait', 'e4'])
  expect(document.querySelectorAll(WAIT_CARD)).toHaveLength(1)
  expect(document.querySelector(WAIT_CARD)?.textContent).toContain(NOTE)
})

it('keeps a comment the owner sends at the bottom while it sends and once the host shows it', () => {
  const local: BotItemEvent = { ...asked, id: 'pending:how', at: at(8, 46) }
  const view = (events: readonly BotItemEvent[], pending?: BotItemPendingComments) => (
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={waiting} events={events} pending={pending} />
    </TooltipProvider>
  )
  const { rerender } = render(view([approved, linked, movedToWait], sending(local)))
  expect(shownOrder()).toEqual(['e1', 'e2', 'wait', 'request:req-how'])

  const hosts: BotItemEvent = { ...asked, data: { ...asked.data, requestId: 'req-how' } }
  rerender(view([approved, linked, movedToWait, hosts]))
  expect(shownOrder()).toEqual(['e1', 'e2', 'wait', 'request:req-how'])
})

it('puts the card by when the wait was set while its move is on a page not loaded yet', () => {
  const later: BotItemEvent = { ...linked, id: 'e7', at: at(8, 30) }
  render(
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={waiting} events={[later, asked]} />
    </TooltipProvider>
  )

  expect(shownOrder()).toEqual(['wait', 'e7', 'e4'])
})

it('shows the item In progress after the owner’s comment, then the bot’s fresh wait below it', () => {
  const movedOn: BotItemEvent = {
    id: 'e5',
    kind: 'status',
    actor: { kind: 'owner' },
    data: { from: 'waiting', to: 'working' },
    at: at(8, 46)
  }
  const view = (item: typeof waiting, events: readonly BotItemEvent[]) => (
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={item} events={events} />
    </TooltipProvider>
  )
  const working = makeTestBotItem(389, { status: 'working', wait: null })
  const { rerender } = render(view(working, [approved, linked, movedToWait, asked, movedOn]))
  expect(document.querySelector(WAIT_CARD)).toBeNull()
  expect(shownOrder()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5'])
  const moved = document.querySelector(`[${BOT_ITEM_ACTIVITY_SLOT_ATTRIBUTE}="e5"]`)
  expect(moved?.textContent).toContain('In progress')

  const FRESH = 'Last two CI checks on #389, about ten minutes.'
  const answered: BotItemEvent = {
    id: 'e6',
    kind: 'commented',
    actor: botActor,
    data: { text: 'Two checks left; about ten minutes.' },
    at: at(8, 47)
  }
  const waitsAgain: BotItemEvent = {
    id: 'e7',
    kind: 'status',
    actor: botActor,
    data: { from: 'working', to: 'waiting', note: FRESH },
    at: at(8, 47)
  }
  const again = makeTestBotItem(389, {
    status: 'waiting',
    wait: { text: FRESH, at: waitsAgain.at }
  })
  rerender(view(again, [approved, linked, movedToWait, asked, movedOn, answered, waitsAgain]))
  expect(shownOrder()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'wait'])
  expect(document.querySelectorAll(WAIT_CARD)).toHaveLength(1)
  expect(document.querySelector(WAIT_CARD)?.textContent).toContain(FRESH)
})
