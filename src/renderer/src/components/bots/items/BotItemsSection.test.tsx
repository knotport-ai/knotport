// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { afterEach, expect, it, vi } from 'vitest'
import { botItemAskText, botItemQuestionView } from '../../../../../shared/bots/bot-item-ask'
import { botItemDeliveryAsk } from '../../../../../shared/bots/bot-item-delivery'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { Bot } from '../../../../../shared/bot-types'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'

const NOW = Date.parse('2026-11-14T12:00:00Z')

const BOT: Bot = {
  id: 'bot-1',
  name: 'Reviewer',
  hostId: 'local',
  folder: 'reviewer',
  folderWorkspaceId: 'w1',
  agent: 'codex',
  avatar: null,
  paused: false,
  permissionMode: 'ask',
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  chatSessionId: 'home',
  linear: null,
  github: null,
  createdAt: 1,
  updatedAt: 1
}

const question = vi.hoisted(() => ({ prompt: '', awaited: '' }))
vi.mock('../use-bot-session-prompt', () => ({
  useBotSessionPrompt: () => ({
    prompt: question.prompt ? { body: { kind: 'question', question: question.prompt } } : null
  })
}))
vi.mock('../../native-chat/prompts/use-structured-agent-session-async-question-skip', () => ({
  useStructuredAgentSessionAsyncQuestionSkip: () => ({
    awaiting: question.awaited ? { text: question.awaited, itemId: 'ask' } : undefined,
    save: vi.fn()
  })
}))
vi.mock('./use-bot-items', () => ({
  useBotChatItems: () => ({ read: null, failed: false, retry: vi.fn(), readMore: vi.fn() }),
  readMoreBotItems: vi.fn()
}))
vi.mock('../AddConnectorDialog', () => ({ manageConnectors: vi.fn() }))
vi.mock('../bot-automation-open', () => ({ openBotAutomation: vi.fn() }))

import { BOT_ITEM_NO_FILTER } from '../../../../../shared/bots/bot-item-groups'
import type { BotNeedsYouAsks } from '../BotNeedsYouSection'
import { BotItemsSection } from './BotItemsSection'
import { useBotItemsShownList } from './use-bot-items-shown-list'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const NO_ASKS: BotNeedsYouAsks = { needs: [], stoppedForSignIn: [], itemOf: () => null }

const REQUEST: BotNeedsYouAsks = {
  needs: [
    {
      kind: 'connector',
      key: 'connector:github',
      connector: {
        kind: 'github',
        key: 'github',
        title: { service: 'GitHub', name: null },
        needsOwner: true
      }
    }
  ],
  stoppedForSignIn: [],
  itemOf: () => null
}
const planned = makeTestBotItem(3, { status: 'planned', lastActivityAt: NOW })
const read = { items: [planned], counts: {}, seenEventId: 'e0' }

function Section({
  asks,
  items = read.items
}: {
  asks: BotNeedsYouAsks
  items?: BotItem[]
}): React.JSX.Element {
  const list = useBotItemsShownList(BOT, { ...read, items }, BOT_ITEM_NO_FILTER, NOW, 'e0')
  return (
    <BotItemsSection
      bot={BOT}
      list={list}
      seenEventId={read.seenEventId}
      filter={BOT_ITEM_NO_FILTER}
      onFilter={() => {}}
      now={NOW}
      focusUid={null}
      onOpen={() => {}}
      botRead={{ state: 'ready', retry: () => {} }}
      asks={asks}
      offline={false}
      focusFallback={{ current: null }}
    />
  )
}

it('shows the idle status above planned items after the owner resolves the last request', () => {
  const panel = render(<Section asks={REQUEST} />, { wrapper: TooltipProvider })
  expect(screen.queryByRole('status')).toBeNull()

  panel.rerender(<Section asks={NO_ASKS} />)
  const status = screen.getByRole('status')
  const plannedFold = screen.getByRole('button', { name: /Planned/ })
  expect(
    status.compareDocumentPosition(plannedFold) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
})

function InProgress({ count }: { count: number }): React.JSX.Element {
  const items = Array.from({ length: count }, (_, i) =>
    makeTestBotItem(10 + i, { status: 'working', lastActivityAt: NOW - i })
  )
  const list = useBotItemsShownList(
    BOT,
    { items, counts: {}, seenEventId: 'e0' },
    BOT_ITEM_NO_FILTER,
    NOW,
    'e0'
  )
  return (
    <BotItemsSection
      bot={BOT}
      list={list}
      seenEventId="e0"
      filter={BOT_ITEM_NO_FILTER}
      onFilter={() => {}}
      now={NOW}
      focusUid={null}
      onOpen={() => {}}
      botRead={{ state: 'ready', retry: () => {} }}
      asks={NO_ASKS}
      offline={false}
      focusFallback={{ current: null }}
    />
  )
}

it('lists a group of six rows whole rather than behind "Show 1 more"', () => {
  render(<InProgress count={6} />, { wrapper: TooltipProvider })
  expect(screen.queryByRole('button', { name: /^Show \d+ more$/ })).toBeNull()
  cleanup()
  render(<InProgress count={7} />, { wrapper: TooltipProvider })
  expect(screen.getByRole('button', { name: 'Show 2 more' })).toBeTruthy()
})

it.each([
  ['Choose   the\nrelease date?', 'Older question?', 'Choose the release date?'],
  ['', '  Where\n should it ship? ', 'Where should it ship?'],
  ['   ', 'Where should it ship?', 'Where should it ship?'],
  ['', '   ', 'Your chat with Reviewer']
])(
  'uses the pending Home question in Decide with a fallback for empty text',
  (prompt, awaited, title) => {
    question.prompt = prompt
    question.awaited = awaited
    const view = render(<Section asks={{ ...NO_ASKS, needs: [{ kind: 'chat', key: 'chat' }] }} />, {
      wrapper: TooltipProvider
    })
    expect(screen.getByText('Decide')).toBeTruthy()
    expect(screen.getByRole('button', { name: `Open: ${title}` })).toBeTruthy()
    expect(
      view.container.querySelector('[data-need-key="chat"] [data-bot-item-status="needs_you"]')
    ).toBeTruthy()
    expect(view.container.querySelector('[data-needs-you-group="decision"] svg')).toBeNull()
    if (!prompt && awaited) {
      expect(screen.getByRole('button', { name: `Skip: ${title}` })).toBeTruthy()
    }
  }
)

it('uses the same hand for the live question and numbered owner-action rows below icon-free captions', () => {
  const items = [
    makeTestBotItem(11, {
      status: 'needs_you',
      question: { eventId: 'e11', text: 'Which release date?', intent: 'decision' },
      lastActivityAt: NOW
    }),
    makeTestBotItem(12, {
      status: 'needs_you',
      question: { eventId: 'e12', text: 'Check the export.', intent: 'verify' },
      lastActivityAt: NOW
    }),
    makeTestBotItem(13, {
      status: 'waiting',
      wait: { at: NOW, text: 'The nightly build', waitsOn: 'event' },
      lastActivityAt: NOW
    })
  ]
  question.prompt = 'Should I notify the release team?'
  question.awaited = ''
  const { container } = render(
    <Section asks={{ ...NO_ASKS, needs: [{ kind: 'chat', key: 'chat' }] }} items={items} />,
    { wrapper: TooltipProvider }
  )
  const liveGlyph = container.querySelector('[data-need-key="chat"] svg')
  expect(
    screen.getByRole('button', { name: 'Open: Should I notify the release team?' })
  ).toBeTruthy()
  expect(liveGlyph?.getAttribute('data-bot-item-status')).toBe('needs_you')
  expect(liveGlyph?.getAttribute('fill')).toBe('none')
  expect(liveGlyph?.querySelector('circle')).toBeNull()
  for (const [label, number, status] of [
    ['Decide', 11, 'needs_you'],
    ['Verify', 12, 'needs_you'],
    ['External event', 13, 'waiting']
  ] as const) {
    const heading = screen.getByText(label).parentElement!
    expect(heading.querySelector('svg')).toBeNull()
    expect(heading.classList.contains('text-[11px]')).toBe(true)
    expect(heading.classList.contains('leading-4')).toBe(true)
    const row = container.querySelector(`[data-bot-item="${number}"]`)
    expect(heading.nextElementSibling?.contains(row)).toBe(true)
    const icon = row?.querySelector(`svg[data-bot-item-status="${status}"]`)
    expect(icon?.parentElement?.nextElementSibling?.textContent).toBe(`#${number}`)
    if (status === 'needs_you') {
      expect(icon?.outerHTML).toBe(liveGlyph?.outerHTML)
    }
  }
})

it('retains row and hover actions when a task is selected', () => {
  const item = makeTestBotItem(15, {
    title: 'Compare builds',
    status: 'working',
    lastActivityAt: NOW
  })
  const { container } = render(<Section asks={NO_ASKS} items={[item]} />, {
    wrapper: TooltipProvider
  })
  const row = container.querySelector('[data-bot-item="15"]')!
  const open = screen.getByRole('button', { name: /#15 Compare builds/ })
  const glyph = open.querySelector('[data-bot-item-status="working"]')!
  expect(glyph.parentElement?.nextElementSibling?.textContent).toBe('#15')
  expect(open.className).toContain('focus-visible:ring-1')
  const select = row.querySelector('[role="checkbox"]')!
  expect(select.className).toContain('group-hover/item:flex')
  expect(select.className).toContain('group-has-[:focus-visible]/item:flex')
  fireEvent.click(select)
  expect(select.getAttribute('aria-checked')).toBe('true')
  expect(open.contains(glyph)).toBe(true)
  expect(row.querySelector('[aria-label="Done"]')).toBeTruthy()
  expect(row.querySelector('[aria-label="Snooze"]')).toBeTruthy()
  expect(row.querySelector('[aria-label="Cancel"]')).toBeTruthy()
})

it('omits the default delivery subtitle under Verify and shows the custom check', () => {
  const defaultAsk = botItemDeliveryAsk('The export is ready.')
  const customAsk = botItemDeliveryAsk(
    'The export is ready.',
    'Does the CSV include archived rows?'
  )
  const items = [defaultAsk, customAsk].map((ask, i) =>
    makeTestBotItem(21 + i, {
      status: 'needs_you',
      question: botItemQuestionView(`e${21 + i}`, { ask, text: botItemAskText(ask) }),
      lastActivityAt: NOW
    })
  )
  const { container } = render(<Section asks={NO_ASKS} items={items} />, {
    wrapper: TooltipProvider
  })
  const group = screen.getByRole('list', { name: 'Verify' })
  const defaultRow = container.querySelector('[data-bot-item="21"]')
  const customRow = container.querySelector('[data-bot-item="22"]')
  expect(group.contains(defaultRow)).toBe(true)
  expect(group.contains(customRow)).toBe(true)
  expect(defaultRow?.querySelector('[data-bot-item-open]')?.textContent).not.toContain(
    'Accept this delivery?'
  )
  expect(defaultRow?.querySelector('[data-bot-item-owner-action]')).toBeNull()
  expect(customRow?.querySelector('[data-bot-item-owner-action]')?.textContent).toBe(
    'Does the CSV include archived rows?'
  )
})
