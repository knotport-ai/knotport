// @vitest-environment happy-dom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import {
  buildPrivateCopilotSourceLink,
  type PrivateCopilotConversationSnapshot,
  type PrivateCopilotSuggestion
} from '../../../../../shared/conversations/private-copilot'
import { PrivateCopilotHeaderToggle } from './PrivateCopilotHeaderToggle'
import { PrivateCopilotTray } from './PrivateCopilotTray'
import { clampPopupDragOffset } from './use-floating-popup-drag'
import { usePrivateCopilotTrayState } from './use-private-copilot-tray-state'

const OWNER_ID = AccountIdSchema.parse('acct_owner_ui')
const LIN_ID = AccountIdSchema.parse('acct_lin_ui')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const MSG_CLIENT = ClientMessageIdSchema.parse('0193a600-0001-7000-8000-000000000009')
const MSG_SERVER = ServerMessageIdSchema.parse('0193a600-1001-7000-8000-000000000009')
const BOT = makeTestBot({ id: BotIdSchema.parse('bot-ops'), name: 'Release Ops', agent: 'codex' })

function makeSuggestion(id: string, title: string, createdAtMs: number): PrivateCopilotSuggestion {
  const sourceLink = buildPrivateCopilotSourceLink('group', CONV_ID, `srv:${MSG_SERVER}`)
  return {
    id,
    conversationId: CONV_ID,
    conversationKind: 'group',
    sourceMessageKey: `srv:${id}`,
    sourceServerId: MSG_SERVER,
    sourceClientId: MSG_CLIENT,
    sourceServerSeq: 6,
    sourceSenderId: LIN_ID,
    sourceSenderName: 'Lin',
    sourceExcerpt: `Excerpt for ${title}`,
    sourceLink,
    title,
    summary: `Summary for ${title}`,
    evidence: `Evidence for ${title}`,
    suggestedScope: `Scope for ${title}`,
    draftReply: `Draft reply for ${title}`,
    status: 'pending',
    estimatedCostMicroUsd: 250,
    createdAtMs,
    updatedAtMs: createdAtMs
  }
}

function makeSnapshot(
  enabled: boolean,
  suggestions: readonly PrivateCopilotSuggestion[] = enabled
    ? [makeSuggestion('sugg-ui-1', 'Share 2.14.0 release checklist before 4pm', 2_000)]
    : []
): PrivateCopilotConversationSnapshot {
  const sourceLink = buildPrivateCopilotSourceLink('group', CONV_ID, `srv:${MSG_SERVER}`)
  return {
    accountId: OWNER_ID,
    conversationId: CONV_ID,
    config: {
      conversationId: CONV_ID,
      enabled,
      paused: false,
      preferredBotId: BotIdSchema.parse(BOT.id),
      enabledAtSequence: 5,
      enabledAtMs: 1_000,
      updatedAtMs: 1_000
    },
    suggestions,
    tasks: enabled
      ? [
          {
            id: 'task-ui-1',
            conversationId: CONV_ID,
            conversationKind: 'group',
            suggestionId: null,
            sourceMessageKey: 'srv:prev',
            sourceLink,
            sourceClientId: MSG_CLIENT,
            botItemUid: 'item-1',
            targetBotId: BOT.id,
            targetBotName: BOT.name,
            delegatedSessionId: 'sub-thread-1',
            providerAgent: 'codex',
            providerModel: 'gpt-5.6-sol',
            title: 'Verify migration notes',
            scope: 'Verify migration notes',
            status: 'working',
            progressNote: null,
            resultSummary: null,
            createdAtMs: 1_500,
            updatedAtMs: 1_500
          }
        ]
      : [],
    notifications: [],
    activeEvaluations: 0,
    limitState: 'ok',
    dailyEvaluationCount: 1,
    dailyEvaluationLimit: 300
  }
}

function InteractiveHost({
  initialSuggestions
}: {
  initialSuggestions: readonly PrivateCopilotSuggestion[]
}): React.JSX.Element {
  const [suggestions, setSuggestions] = useState(initialSuggestions)
  const snapshot = makeSnapshot(true, suggestions)
  const tray = usePrivateCopilotTrayState(snapshot)

  return (
    <TooltipProvider>
      <div>
        <PrivateCopilotHeaderToggle
          enabled={snapshot.config.enabled}
          paused={snapshot.config.paused}
          pendingCount={tray.pendingCount}
          open={tray.isOpen}
          onToggle={tray.toggleFromHeader}
        />
        <button
          type="button"
          onClick={() =>
            setSuggestions((prev) => [
              makeSuggestion(
                `sugg-new-${prev.length + 1}`,
                `Newest arrival ${prev.length + 1}`,
                9_000
              ),
              ...prev
            ])
          }
        >
          Push incoming
        </button>
        <PrivateCopilotTray
          accountId={OWNER_ID}
          conversationId={CONV_ID}
          snapshot={snapshot}
          localBots={[BOT]}
          open={tray.isOpen}
          onCollapse={tray.collapse}
          onEnabled={tray.open}
          onClose={tray.resetAfterDisable}
          actions={{
            onDismiss: async (id) => {
              setSuggestions((prev) => prev.filter((item) => item.id !== id))
            },
            onDismissAll: async () => {
              setSuggestions([])
            }
          }}
        />
      </div>
    </TooltipProvider>
  )
}

describe('PrivateCopilotTray', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows opt-in prompt when disabled and calls setConfig on Enable', async () => {
    const onSetConfig = vi.fn().mockResolvedValue(undefined)
    render(
      <PrivateCopilotTray
        accountId={OWNER_ID}
        conversationId={CONV_ID}
        snapshot={makeSnapshot(false)}
        localBots={[BOT]}
        open
        actions={{ onSetConfig }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Enable for this chat/i }))
    await waitFor(() => {
      expect(onSetConfig).toHaveBeenCalledWith({ enabled: true, paused: false })
    })
  })

  it('supports source link jump, local draft insert, save, dismiss, delegate review, pause, and cancel task', async () => {
    const onJumpToMessage = vi.fn()
    const onDraftReply = vi.fn()
    const onOpenDelegatedThread = vi.fn()
    const onSetConfig = vi.fn().mockResolvedValue(undefined)
    const onSaveTask = vi.fn().mockResolvedValue(undefined)
    const onDismiss = vi.fn().mockResolvedValue(undefined)
    const onDelegated = vi.fn().mockResolvedValue(undefined)
    const onCancelTask = vi.fn().mockResolvedValue(undefined)

    render(
      <PrivateCopilotTray
        accountId={OWNER_ID}
        conversationId={CONV_ID}
        snapshot={makeSnapshot(true)}
        localBots={[BOT]}
        open
        onJumpToMessage={onJumpToMessage}
        onDraftReply={onDraftReply}
        onOpenDelegatedThread={onOpenDelegatedThread}
        actions={{ onSetConfig, onSaveTask, onDismiss, onDelegated, onCancelTask }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /From Lin:/i }))
    expect(onJumpToMessage).toHaveBeenCalledWith(MSG_CLIENT)

    fireEvent.click(screen.getByRole('button', { name: /Draft reply/i }))
    expect(onDraftReply).toHaveBeenCalledWith(
      'Draft reply for Share 2.14.0 release checklist before 4pm'
    )

    fireEvent.click(screen.getByRole('button', { name: /Save task/i }))
    await waitFor(() => expect(onSaveTask).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: /^Delegate$/i }))
    fireEvent.click(screen.getByRole('button', { name: /Confirm delegate/i }))
    await waitFor(() =>
      expect(onDelegated).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sugg-ui-1' }),
        BOT,
        'Scope for Share 2.14.0 release checklist before 4pm'
      )
    )

    fireEvent.click(screen.getByRole('button', { name: /Open delegated thread/i }))
    expect(onOpenDelegatedThread).toHaveBeenCalledWith(BOT.id, 'sub-thread-1')
    fireEvent.click(screen.getByRole('button', { name: /Cancel private task/i }))
    await waitFor(() => expect(onCancelTask).toHaveBeenCalledWith('task-ui-1'))

    fireEvent.click(screen.getByRole('button', { name: /Pause/i }))
    await waitFor(() => expect(onSetConfig).toHaveBeenCalledWith({ paused: true }))

    fireEvent.click(screen.getByRole('button', { name: /Dismiss suggestion/i }))
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith('sugg-ui-1'))
  })

  it('defaults to 1 / N single focus, cycles prev/next, toggles Show all with bounded scroll, clamps on dismiss/arrival, and supports Dismiss all', async () => {
    const threeSuggestions = [
      makeSuggestion('sugg-1', 'Newest suggestion', 3_000),
      makeSuggestion('sugg-2', 'Second suggestion', 2_000),
      makeSuggestion('sugg-3', 'Oldest suggestion', 1_000)
    ]
    render(<InteractiveHost initialSuggestions={threeSuggestions} />)

    // Default single-suggestion focus on newest (1 / 3)
    expect(screen.getByText('1 / 3')).toBeTruthy()
    expect(screen.getByText('Newest suggestion')).toBeTruthy()
    expect(screen.queryByText('Second suggestion')).toBeNull()
    expect(screen.queryByText('Oldest suggestion')).toBeNull()

    // Prev/next cycling
    fireEvent.click(screen.getByRole('button', { name: /Next suggestion/i }))
    expect(screen.getByText('2 / 3')).toBeTruthy()
    expect(screen.getByText('Second suggestion')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Next suggestion/i }))
    expect(screen.getByText('3 / 3')).toBeTruthy()
    expect(screen.getByText('Oldest suggestion')).toBeTruthy()

    // Dismissing the last item clamps cleanly to index 1 (2 / 2, Second suggestion)
    fireEvent.click(screen.getByRole('button', { name: /Dismiss suggestion/i }))
    await waitFor(() => {
      expect(screen.getByText('2 / 2')).toBeTruthy()
      expect(screen.getByText('Second suggestion')).toBeTruthy()
    })

    // New arrival while focused on Second suggestion keeps focus stable (now 3 / 3)
    fireEvent.click(screen.getByRole('button', { name: 'Push incoming' }))
    expect(screen.getByText('3 / 3')).toBeTruthy()
    expect(screen.getByText('Second suggestion')).toBeTruthy()

    // Toggle Show all 3 -> renders all 3 inside bounded scrollable body
    fireEvent.click(screen.getByRole('button', { name: /Show all 3/i }))
    expect(screen.getByText('Newest arrival 3')).toBeTruthy()
    expect(screen.getByText('Newest suggestion')).toBeTruthy()
    expect(screen.getByText('Second suggestion')).toBeTruthy()
    const scrollBody = document.querySelector('[data-private-copilot-scroll-body]')
    expect(scrollBody?.getAttribute('data-scrollable')).toBe('true')
    expect(scrollBody?.className).toContain('max-h-72')
    expect(scrollBody?.className).toContain('overflow-y-auto')

    // Toggle back to Show one
    fireEvent.click(screen.getByRole('button', { name: /Show one/i }))
    expect(screen.getByText('3 / 3')).toBeTruthy()

    // Dismiss all clears all pending suggestions
    fireEvent.click(screen.getByRole('button', { name: /Dismiss all/i }))
    await waitFor(() => {
      expect(screen.queryByText('Second suggestion')).toBeNull()
      expect(document.querySelector('[data-private-copilot-multi-controls]')).toBeNull()
    })
  })

  it('genuinely collapses while suggestions and tasks exist and stays collapsed on new arrivals while updating header badge', () => {
    const threeSuggestions = [
      makeSuggestion('sugg-1', 'Newest suggestion', 3_000),
      makeSuggestion('sugg-2', 'Second suggestion', 2_000),
      makeSuggestion('sugg-3', 'Oldest suggestion', 1_000)
    ]
    render(<InteractiveHost initialSuggestions={threeSuggestions} />)

    expect(document.querySelector('[data-private-copilot-tray]')).not.toBeNull()
    expect(screen.getByText('Your Copilot')).toBeTruthy()
    expect(screen.queryByText(/Only visible to you · Never posts to chat/)).toBeNull()
    expect(document.querySelector('[data-private-copilot-title]')?.getAttribute('title')).toBe(
      'Only visible to you · Never posts to chat'
    )
    expect(document.querySelector('[data-private-copilot-badge]')?.textContent).toBe('3')

    // Collapse via tray collapse chevron even while 3 pending suggestions + 1 active task exist
    fireEvent.click(screen.getByRole('button', { name: /Collapse Your Copilot/i }))
    expect(document.querySelector('[data-private-copilot-tray]')).toBeNull()

    // Incoming suggestion updates badge count (3 -> 4) WITHOUT force-reopening the collapsed tray
    fireEvent.click(screen.getByRole('button', { name: 'Push incoming' }))
    expect(document.querySelector('[data-private-copilot-tray]')).toBeNull()
    expect(document.querySelector('[data-private-copilot-badge]')?.textContent).toBe('4')

    // Clicking the header toggle reopens the tray cleanly
    fireEvent.click(document.querySelector('[data-private-copilot-toggle]')!)
    expect(document.querySelector('[data-private-copilot-tray]')).not.toBeNull()
    expect(screen.getByText('1 / 4')).toBeTruthy()

    // Clicking the header toggle again collapses it cleanly
    fireEvent.click(document.querySelector('[data-private-copilot-toggle]')!)
    expect(document.querySelector('[data-private-copilot-tray]')).toBeNull()
  })

  it('renders as a floating overlay, closes on Escape, clamps drag offsets within container, and ignores button clicks during drag', () => {
    const threeSuggestions = [
      makeSuggestion('sugg-1', 'Newest suggestion', 3_000),
      makeSuggestion('sugg-2', 'Second suggestion', 2_000),
      makeSuggestion('sugg-3', 'Oldest suggestion', 1_000)
    ]
    render(<InteractiveHost initialSuggestions={threeSuggestions} />)

    const popup = document.querySelector('[data-private-copilot-tray]')
    expect(popup?.getAttribute('data-private-copilot-floating')).toBe('true')
    expect(popup?.getAttribute('role')).toBe('dialog')
    expect(popup?.className).toContain('absolute')
    expect(popup?.className).toContain('top-11')
    expect(popup?.className).toContain('right-4')

    // Clicking an interactive button inside the drag header must NOT start dragging
    const pauseButton = screen.getByRole('button', { name: /Pause/i })
    fireEvent.pointerDown(pauseButton, { button: 0, pointerId: 1, clientX: 500, clientY: 60 })
    expect(popup?.getAttribute('data-dragging')).toBe('false')

    // Pure viewport clamping keeps the floating popup inside its container with margin
    const container = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 }
    const base = { left: 564, top: 44, right: 984, bottom: 320, width: 420, height: 276 }
    expect(clampPopupDragOffset({ x: 500, y: -200 }, base, container, 8)).toEqual({ x: 8, y: -36 })
    expect(clampPopupDragOffset({ x: -1200, y: 900 }, base, container, 8)).toEqual({
      x: -556,
      y: 472
    })

    // Dragging the non-button header handle starts drag and cleans up on pointerUp
    const handle = document.querySelector('[data-private-copilot-drag-handle]')!
    fireEvent.pointerDown(handle, { button: 0, pointerId: 2, clientX: 600, clientY: 60 })
    expect(popup?.getAttribute('data-dragging')).toBe('true')
    fireEvent.pointerUp(handle, { button: 0, pointerId: 2, clientX: 540, clientY: 100 })
    expect(popup?.getAttribute('data-dragging')).toBe('false')

    // Escape closes/collapses the floating popup back into the header pill
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.querySelector('[data-private-copilot-tray]')).toBeNull()

    // New arrival while Escape-collapsed keeps it collapsed and updates badge
    fireEvent.click(screen.getByRole('button', { name: 'Push incoming' }))
    expect(document.querySelector('[data-private-copilot-tray]')).toBeNull()
    expect(document.querySelector('[data-private-copilot-badge]')?.textContent).toBe('4')
  })
})
