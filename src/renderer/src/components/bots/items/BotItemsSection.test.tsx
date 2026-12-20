// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { afterEach, expect, it, vi } from 'vitest'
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

function Section({ asks }: { asks: BotNeedsYouAsks }): React.JSX.Element {
  const list = useBotItemsShownList(BOT, read, BOT_ITEM_NO_FILTER, NOW, 'e0')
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
    expect(view.container.querySelector('[data-need-key="chat"] svg')).toBeTruthy()
    if (!prompt && awaited) {
      expect(screen.getByRole('button', { name: `Skip: ${title}` })).toBeTruthy()
    }
  }
)
