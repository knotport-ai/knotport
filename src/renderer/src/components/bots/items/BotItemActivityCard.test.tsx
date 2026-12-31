// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type {
  KnotportProfileAuthStatus,
  KnotportProfileCloudSummary
} from '../../../../../shared/knotport-profiles/knotport-profiles'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemActivityCard, BotItemDirectory } from './BotItemActivityCard'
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

it.each(['bot', 'owner', 'needs-you', 'owner-action'] as const)(
  'draws the focus ring of a %s card for keyboard focus only',
  (tone) => {
    render(
      <TooltipProvider>
        <BotItemActivityCard avatar={null} name="Sam" at={1} tone={tone} role="article" />
      </TooltipProvider>
    )
    const classes = [...screen.getByRole('article').classList]
    expect(classes).toContain('focus-visible:ring-2')
    expect(classes).toContain('focus-visible:ring-ring/50')
    // A click or a jump focuses the card from code: a plain focus style would show there too.
    expect(classes.filter((name) => name.startsWith('focus:'))).toEqual([])
  }
)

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
    (field) =>
      screen.getByRole('region', { name: `${fixtureCos.name} changed ${field}` }).textContent
  )
  expect(blocks).toEqual([
    'Before: Fix BAfter: Merge fix B',
    'Before: MergedAfter: Merged and tagged'
  ])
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
  act(() => {
    useAppStore.setState({
      knotportProfileAuthStatus: {
        ...CONNECTED_AUTH,
        cloud: {
          ...CLOUD,
          self: { avatar: { source: 'uploaded', uploadedAsset: UPLOADED_AVATAR } }
        }
      }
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
      knotportProfileAuthStatus: CONNECTED_AUTH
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
      knotportProfileAuthStatus: null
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
      knotportProfileAuthStatus: {
        ...CONNECTED_AUTH,
        cloud: {
          ...CLOUD,
          self: { avatar: { source: 'uploaded', uploadedAsset: UPLOADED_AVATAR } }
        }
      }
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
  expect(ownerCard?.textContent).toContain('You')
  expect(ownerCard?.className).toContain('bg-[#f1f1f1]')
  expect(ownerCard?.className).toContain('dark:bg-[#303030]')
  expect(ownerCard?.className).not.toContain('bg-bot-item-owner-surface')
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

it('shows the visible peer face for mail and moves, with a snapshot fallback after deletion', () => {
  const peer = { ...fixtureCos, id: 'specialist', name: 'Renamed' }
  const item = makeTestBotItem(73, { owner: { botId: fixtureCos.id, name: fixtureCos.name } })
  const events: BotItemEvent[] = ['handoff', 'question', 'reply', 'status'].map((purpose, i) => ({
    id: `e${i}`,
    kind: 'commented',
    at: i,
    actor: { kind: 'knotport', why: `bot-${purpose}` },
    data: { text: 'Message from someone else', purpose },
    sender: { botId: peer.id, name: 'Snapshot', fromWorker: purpose === 'status' }
  }))
  events.push({
    id: 'move',
    kind: 'status',
    actor: { ...agent, botId: peer.id },
    at: 5,
    data: { from: 'planned', to: 'working' }
  })
  const page = (bots: (typeof peer)[]) => (
    <TooltipProvider>
      <BotItemDirectory value={new Map(bots.map((bot) => [bot.id, bot]))}>
        <BotItemActivityList bot={fixtureCos} item={item} events={events} />
      </BotItemDirectory>
    </TooltipProvider>
  )
  const { container, rerender } = render(page([peer]))
  expect(screen.getAllByText('Renamed')).toHaveLength(4)
  expect(screen.getByText('Renamed · Worker')).toBeTruthy()
  expect(screen.queryByText('Needs you')).toBeNull()
  expect(screen.queryByText('Knotport')).toBeNull()
  const images = Array.from(container.querySelectorAll('img'), (img) => img.src)
  expect(images).toHaveLength(5)
  expect(new Set(images).size).toBe(1)
  expect(container.querySelector('[data-item-activity-event] > span img')).toBeTruthy()
  expect(container.querySelector('[data-item-activity-event] > div svg')).toBeTruthy()
  rerender(page([]))
  expect(screen.getAllByText('Snapshot')).toHaveLength(3)
  expect(container.querySelector('img')).toBeNull()
})

it('credits the starter and provider on both worker rows, never inventing a starter', () => {
  const peer = { ...fixtureCos, id: 'starter', name: 'Coordinator' }
  const item = makeTestBotItem(73, {
    links: [
      {
        kind: 'dispatch',
        ref: 'test',
        agent: 'codex',
        starterBotId: peer.id,
        latest: null,
        title: 'Audit',
        state: 'completed',
        host: null,
        startedAt: 1,
        settledAt: 2,
        report: null,
        pr: null
      }
    ]
  })
  const page = (visible: boolean) => (
    <TooltipProvider>
      <BotItemDirectory value={new Map(visible ? [[peer.id, peer]] : [])}>
        <BotItemActivityList bot={fixtureCos} item={item} events={[]} />
      </BotItemDirectory>
    </TooltipProvider>
  )
  const { rerender } = render(page(true))
  expect(screen.getAllByText('Coordinator · Codex')).toHaveLength(2)
  rerender(page(false))
  expect(screen.getAllByText('Codex')).toHaveLength(2)
  expect(screen.queryByText(fixtureCos.name)).toBeNull()
})
