// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type {
  KnotportProfileAuthStatus,
  KnotportProfileCloudSummary,
  SavedKnotportAccountSummary
} from '../../../../../shared/knotport-profiles/knotport-profiles'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemActivityList } from './BotItemActivityList'
import { BotItemAssigneeRow } from './BotItemAssigneeMenu'
import { BotItemLinkChips } from './BotItemLinkChips'
import { BOT_ITEM_OPEN_QUESTION_BLOCK } from './BotItemQuickReplyRows'

const UPLOADED_AVATAR =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const CLOUD: KnotportProfileCloudSummary = {
  cloudProfileId: 'c1',
  userId: 'user-owner-1',
  email: 'owner@example.com',
  displayName: 'Sam York',
  linkedAt: 1
}

const CONNECTED_AUTH: KnotportProfileAuthStatus = {
  activeProfileId: 'local-default',
  configured: true,
  state: 'connected',
  persistence: 'encrypted',
  cloud: CLOUD
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

const agent = { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' } as const

it.each([
  ['decision', 'Decision needed'],
  ['verify', 'Ready for verification']
] as const)('uses the Activity color block for an open %s ask', (intent, label) => {
  const prompt = 'Is the release checklist complete?'
  const ask: BotItemEvent = {
    id: 'release-check',
    kind: 'commented',
    actor: agent,
    data: {
      ask: { intent, questions: [{ prompt, options: [{ label: 'Yes' }, { label: 'No' }] }] }
    },
    at: 1
  }
  const item = makeTestBotItem(1, {
    status: 'needs_you',
    question: { eventId: ask.id, text: prompt, intent }
  })
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={item}
        events={[ask]}
        quickReplies={{ send: () => {}, edit: () => {}, restore: () => true, type: () => {} }}
      />
    </TooltipProvider>
  )

  const card = screen.getByRole('article')
  const badge = screen.getByText(label)
  expect(badge.getAttribute('data-owner-action-intent')).toBe(intent)
  expect(badge.closest('[data-item-activity-card]')).toBe(card)
  expect(card.getAttribute('data-item-activity-tone')).toBe('owner-action')
  expect(card.classList.contains('bg-status-warning-background')).toBe(true)
  expect(card.className).not.toContain('before:bg-agent-question')
  expect(screen.getByRole('group', { name: prompt })).toBeTruthy()
})

it('labels each opened field of a two-field edit above its own before and after', () => {
  const edit: BotItemEvent = {
    id: 'e1',
    kind: 'edited',
    actor: agent,
    data: {
      fields: {
        title: { from: 'Fix B', to: 'Merge fix B' },
        doneMeans: { from: 'Merged', to: 'Merged and tagged' }
      }
    },
    at: 1
  }
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={makeTestBotItem(1, { owner: { botId: fixtureCos.id, name: fixtureCos.name } })}
        events={[edit]}
      />
    </TooltipProvider>
  )
  for (const toggle of screen.getAllByRole('button', { expanded: false })) {
    fireEvent.click(toggle)
  }
  const blocks = ['title', 'done means'].map(
    (label) => screen.getByText(label, { exact: true }).parentElement?.textContent
  )
  expect(blocks).toEqual(['titleFix BMerge fix B', 'done meansMergedMerged and tagged'])
})

it("shows Knotport's own status move as a plain row, not an avatar card", () => {
  const move: BotItemEvent = {
    id: 'o1',
    kind: 'status',
    actor: { kind: 'knotport', why: 'usage-limit' },
    data: { from: 'working', to: 'waiting' },
    at: 1
  }
  const { container } = render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={makeTestBotItem(1, { owner: { botId: fixtureCos.id, name: fixtureCos.name } })}
        events={[move]}
      />
    </TooltipProvider>
  )
  expect(screen.getByText('Knotport').parentElement?.textContent).toBe(
    'Knotport moved this to Waiting'
  )
  expect(container.querySelector('[data-item-activity-card]')).toBeNull()
})

it('renders the signed-in user uploaded avatar for You events, comments, and assignee row', () => {
  const saved: SavedKnotportAccountSummary[] = [
    {
      userId: CLOUD.userId,
      cloudProfileId: CLOUD.cloudProfileId,
      email: CLOUD.email,
      displayName: CLOUD.displayName,
      avatar: { source: 'uploaded', uploadedAsset: UPLOADED_AVATAR },
      lastActiveAt: 10,
      isActive: true
    }
  ]
  act(() => {
    useAppStore.setState({
      knotportProfileAuthStatus: CONNECTED_AUTH,
      savedKnotportAccounts: saved
    })
  })
  const events: BotItemEvent[] = [
    {
      id: 'm1',
      kind: 'status',
      actor: { kind: 'owner' },
      data: { from: 'planned', to: 'working' },
      at: 10
    },
    {
      id: 'c1',
      kind: 'commented',
      actor: { kind: 'owner' },
      data: { text: 'Looks good to ship.' },
      at: 20
    }
  ]
  const item = makeTestBotItem(2, {
    owner: { botId: fixtureCos.id, name: fixtureCos.name },
    assignee: { kind: 'owner' }
  })
  const { container } = render(
    <TooltipProvider>
      <dl>
        <BotItemAssigneeRow bot={fixtureCos} item={item} />
      </dl>
      <BotItemActivityList bot={fixtureCos} item={item} events={events} />
    </TooltipProvider>
  )
  const cards = container.querySelectorAll('[data-item-activity-card]')
  expect(cards).toHaveLength(1)
  expect(cards[0]?.querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe(
    UPLOADED_AVATAR
  )
  const eventRows = container.querySelectorAll('[data-item-activity-event]')
  expect(eventRows).toHaveLength(1)
  expect(eventRows[0]?.querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe(
    UPLOADED_AVATAR
  )
  const assigneeImg = container.querySelector<HTMLImageElement>('dl img')
  expect(assigneeImg?.getAttribute('src')).toBe(UPLOADED_AVATAR)
})

it('renders the deterministic glass avatar when signed in without an uploaded photo, and falls back to placeholder when signed out', () => {
  act(() => {
    useAppStore.setState({
      knotportProfileAuthStatus: CONNECTED_AUTH,
      savedKnotportAccounts: []
    })
  })
  const ownerComment: BotItemEvent = {
    id: 'c1',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'Checking avatar.' },
    at: 10
  }
  const item = makeTestBotItem(3, { owner: { botId: fixtureCos.id, name: fixtureCos.name } })
  const { container, rerender } = render(
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={item} events={[ownerComment]} />
    </TooltipProvider>
  )
  const signedInImg = container.querySelector<HTMLImageElement>('[data-item-activity-card] img')
  expect(signedInImg?.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)

  act(() => {
    useAppStore.setState({
      knotportProfileAuthStatus: null,
      savedKnotportAccounts: []
    })
  })
  rerender(
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={item} events={[ownerComment]} />
    </TooltipProvider>
  )
  expect(container.querySelector('[data-item-activity-card] img')).toBeNull()
  expect(container.querySelector('[data-item-activity-card] svg')).not.toBeNull()
})

it('does not show the viewer uploaded avatar for another owner on a shared bot', () => {
  act(() => {
    useAppStore.setState({
      knotportProfileAuthStatus: CONNECTED_AUTH,
      savedKnotportAccounts: [
        {
          userId: CLOUD.userId,
          cloudProfileId: CLOUD.cloudProfileId,
          email: CLOUD.email,
          displayName: CLOUD.displayName,
          avatar: { source: 'uploaded', uploadedAsset: UPLOADED_AVATAR },
          lastActiveAt: 10,
          isActive: true
        }
      ]
    })
  })
  const sharedBot = {
    ...fixtureCos,
    shareViewer: { accountId: 'viewer-2', ownerName: 'Alex', teammates: [] }
  }
  const ownerComment: BotItemEvent = {
    id: 'c1',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'Owner note.' },
    at: 10
  }
  const { container } = render(
    <TooltipProvider>
      <BotItemActivityList
        bot={sharedBot}
        item={makeTestBotItem(4, { owner: { botId: sharedBot.id, name: sharedBot.name } })}
        events={[ownerComment]}
      />
    </TooltipProvider>
  )
  expect(container.querySelector('[data-item-activity-card] img')).toBeNull()
})

it('gives substantive bot cards elevated contrast, distinct owner reply bubbles, and card-less system events', () => {
  const item = makeTestBotItem(81, {
    owner: { botId: fixtureCos.id, name: fixtureCos.name },
    status: 'needs_you',
    question: { eventId: 'ask-2', text: 'Ready to ship?' },
    links: [
      {
        kind: 'dispatch',
        ref: 'dispatch-1',
        latest: null,
        title: 'Fix ucp.resources.discover',
        state: 'completed',
        host: null,
        startedAt: 1,
        settledAt: 2,
        report: { subject: 'Fixed discovery handler', body: null },
        pr: null
      },
      {
        kind: 'file',
        ref: 'src/app.tsx'
      }
    ]
  })
  const events: BotItemEvent[] = [
    {
      id: 'made-1',
      kind: 'made',
      actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
      data: {},
      at: 0
    },
    {
      id: 'status-1',
      kind: 'status',
      actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
      data: { from: 'planned', to: 'working' },
      at: 1
    },
    {
      id: 'ask-1',
      kind: 'commented',
      actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
      data: {
        text: 'Pick target',
        ask: {
          questions: [
            { prompt: 'Region?', options: [{ label: 'US' }] },
            { prompt: 'Canary?', options: [{ label: 'Yes' }] }
          ]
        }
      },
      at: 3
    },
    {
      id: 'reply-1',
      kind: 'commented',
      actor: { kind: 'owner' },
      data: { text: 'Region? → US\nCanary? → Yes', answers: 'ask-1' },
      at: 4
    },
    {
      id: 'ask-2',
      kind: 'commented',
      actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
      data: {
        text: 'Ready to ship?',
        ask: { questions: [{ prompt: 'Ready to ship?', options: [] }] }
      },
      at: 5
    }
  ]

  const { container } = render(
    <TooltipProvider>
      <BotItemLinkChips bot={fixtureCos} links={item.links} chat="Home" />
      <BotItemActivityList
        bot={fixtureCos}
        item={item}
        events={events}
        quickReplies={{ send: () => {}, edit: () => {}, restore: () => true, type: () => {} }}
      />
    </TooltipProvider>
  )

  // Substantive cards: Worker finished, answered 2-of-2 ask, owner reply, and open Needs you ask.
  const cards = [...container.querySelectorAll<HTMLElement>('[data-item-activity-card]')]
  expect(cards).toHaveLength(4)
  for (const card of cards) {
    expect(card.className).toContain('rounded-xl')
    expect(card.className).toContain('border-0')
    expect(card.className).not.toContain('bg-muted/45')
    expect(card.className).not.toContain('inset-ring')
    expect(card.className).not.toContain('border-border')
  }

  const botCards = cards.filter((card) => card.dataset.itemActivityTone === 'bot')
  expect(botCards).toHaveLength(2)
  for (const card of botCards) {
    expect(card.className).toContain('bg-background')
    expect(card.className).toContain('shadow-[')
  }

  const needsYouCard = cards.find((card) => card.dataset.itemActivityTone === 'needs-you')
  expect(needsYouCard).toBeDefined()
  expect(needsYouCard?.className).toContain('bg-background')
  expect(needsYouCard?.className).toContain('before:bg-agent-question')

  const ownerCard = cards.find((card) => card.dataset.itemActivityTone === 'owner')
  expect(ownerCard).toBeDefined()
  expect(ownerCard?.className).toContain('bg-bot-item-owner-surface')
  expect(ownerCard?.className).not.toContain('bg-background')

  // Quiet system events (added this item, status move, worker started) stay card-less on the rail.
  const eventRows = [...container.querySelectorAll<HTMLElement>('[data-item-activity-event]')]
  expect(eventRows).toHaveLength(3)
  expect(eventRows.map((row) => row.textContent)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('added this item'),
      expect.stringContaining('moved this to'),
      expect.stringContaining('Fix ucp.resources.discover')
    ])
  )
  for (const row of eventRows) {
    expect(row.closest('[data-item-activity-card]')).toBeNull()
    expect(row.className).not.toContain('bg-background')
    expect(row.className).not.toContain('bg-muted/45')
  }

  const workerChip = container.querySelector<HTMLElement>('[data-bot-item-worker-chip]')
  expect(workerChip).not.toBeNull()
  expect(workerChip?.className).toContain('rounded-lg')
  expect(workerChip?.className).toContain('border-0')
  expect(workerChip?.className).toContain('bg-background/90')
  expect(workerChip?.className).toContain('shadow-[0_1px_1px_rgba(15,23,42,0.05)]')
  expect(workerChip?.className).not.toContain('border-border')

  const fileChip = screen.getByRole('button', { name: 'app.tsx' })
  expect(fileChip.className).toContain('rounded-lg')
  expect(fileChip.className).toContain('border-0')
  expect(fileChip.className).toContain('bg-background/90')
  expect(fileChip.className).not.toContain('border-border')

  expect(BOT_ITEM_OPEN_QUESTION_BLOCK).toContain('border-0')
  expect(BOT_ITEM_OPEN_QUESTION_BLOCK).not.toContain('border-border')
})
