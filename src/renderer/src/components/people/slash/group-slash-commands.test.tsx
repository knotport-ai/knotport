// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ClientMessageIdSchema,
  type ChatSnapshot,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import type * as ChatStore from '../chat-client-store'
import { UnifiedGroupChatView } from '../../bots/UnifiedGroupChat'
import { CONV_ID, GROUP, LIN, LOCAL_BOT, SHU } from '../../bots/unified-group-mention-fixtures'

let snapshot: ChatSnapshot = { status: 'off' }
vi.mock('../chat-client-store', async (original) => {
  const actual = await original<typeof ChatStore>()
  return {
    ...actual,
    getChatClientStore: () => ({
      ...actual.getChatClientStore(),
      api: null,
      getSnapshot: () => snapshot
    })
  }
})
vi.mock('@/lib/collaboration/use-collaboration-capabilities', () => ({
  useCollaborationCapabilities: () => ({
    version: 1,
    spaces: true,
    files: true,
    documents: true,
    shares: true,
    activity: true
  })
}))

const summarizeConversation = vi.fn()

// Only the summary call: the chat store reads its own bridge when it mounts, so this goes in after.
function stubSummaryBridge(): void {
  Object.assign(window, { api: { chat: { summarizeConversation } } })
}

afterEach(() => {
  cleanup()
  summarizeConversation.mockReset()
  Reflect.deleteProperty(window, 'api')
  snapshot = { status: 'off' }
})

function message(id: number, senderId: typeof SHU, body: string): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-4466554400${10 + id}`),
    serverId: null,
    conversationId: CONV_ID,
    serverSeq: id,
    senderId,
    senderKind: 'person',
    kind: 'text',
    body,
    createdAt: '2026-12-07T00:05:00Z',
    state: 'read',
    failureReason: null
  }
}

function show() {
  const onSend = vi.fn()
  const onManageMembers = vi.fn()
  const { container } = render(
    <TooltipProvider>
      <UnifiedGroupChatView
        group={GROUP}
        accountId={SHU}
        localBots={[LOCAL_BOT]}
        messages={[message(1, LIN, 'Can we ship Friday?'), message(2, SHU, 'Only if QA signs off')]}
        onSend={onSend}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onManageMembers={onManageMembers}
      />
    </TooltipProvider>
  )
  const input = container.querySelector<HTMLTextAreaElement>(
    '[data-group-composer-column] textarea'
  )!
  const type = (value: string) => {
    act(() => {
      fireEvent.change(input, { target: { value, selectionStart: value.length } })
    })
  }
  const press = (key: string) => {
    act(() => {
      fireEvent.keyDown(input, { key })
    })
  }
  const palette = () =>
    document.querySelector<HTMLElement>('[data-focus-behavior="composer-suggestions"]')
  return { input, onSend, onManageMembers, type, press, palette }
}

describe('group `/` commands', () => {
  it('lists the group’s commands with their reasons and the keyboard hints', () => {
    const { type, palette } = show()
    type('/')
    const surface = palette()
    expect(surface).toBeTruthy()
    const text = surface!.textContent ?? ''
    for (const name of ['/ask', '/delegate', '/discuss', '/summarize', '/doc', '/invite']) {
      expect(text).toContain(name)
    }
    expect(text).not.toContain('/private')
    expect(text).toContain('Bots')
    expect(text).toContain('This Group')
    expect(text).toContain('Needs a second Bot here')
    expect(text).toContain('Navigate')
    expect(text).not.toMatch(/[✨]/u)
  })

  it('sends a path such as /usr/local/bin as a message', () => {
    const { type, press, palette, onSend } = show()
    type('/usr/local/bin')
    expect(palette()).toBeNull()
    press('Enter')
    expect(onSend).toHaveBeenCalledWith('/usr/local/bin', undefined, undefined)
  })

  it('sends an unknown /word as a message after saying nothing matches', () => {
    const { type, press, palette, onSend } = show()
    type('/hello')
    expect(palette()?.textContent).toContain('No commands match “hello”')
    press('Enter')
    expect(onSend).toHaveBeenCalledWith('/hello', undefined, undefined)
  })

  it('runs nothing for a greyed /discuss and never sends it as text', () => {
    const { type, press, onSend, input } = show()
    type('/discuss')
    press('Enter')
    expect(onSend).not.toHaveBeenCalled()
    expect(input.value).toBe('/discuss')
  })

  it('keeps a /summarize result private until it is posted', async () => {
    summarizeConversation.mockResolvedValue({
      ok: true,
      text: '- Friday ship depends on QA\nOpen questions:\n- Who signs off?',
      botName: 'Planner'
    })
    const { type, press, onSend, input } = show()
    stubSummaryBridge()
    type('/sum')
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    expect(summarizeConversation).toHaveBeenCalledWith({
      expectedAccountId: SHU,
      conversationId: CONV_ID,
      botId: null,
      messages: [
        { author: 'Lin', text: 'Can we ship Friday?' },
        { author: 'You', text: 'Only if QA signs off' }
      ]
    })
    expect(input.value).toBe('')
    expect(screen.getByText('Only you can see this')).toBeTruthy()
    expect(screen.getByText('Summary by Planner')).toBeTruthy()
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Post to chat' }))
    expect(onSend).toHaveBeenCalledExactlyOnceWith(
      '- Friday ship depends on QA\nOpen questions:\n- Who signs off?'
    )
    expect(screen.queryByText('Only you can see this')).toBeNull()
    press('Escape')
  })

  it('opens the members panel for /invite and the task form for /delegate', () => {
    const { type, press, onManageMembers, onSend } = show()
    type('/inv')
    press('Enter')
    expect(onManageMembers).toHaveBeenCalledOnce()
    type('/delegate Draft the release notes')
    press('Enter')
    expect(screen.getByRole('dialog').textContent).toContain('Delegate')
    expect(screen.getByDisplayValue('Draft the release notes')).toBeTruthy()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('turns /ask into an @ mention with the Bot list open', () => {
    const { type, press, input } = show()
    type('/ask what changed?')
    press('Enter')
    expect(input.value).toBe('@what changed?')
    expect(screen.getByTestId('unified-group-mention-picker')).toBeTruthy()
  })

  it('stays a message after Esc until the draft stops being a command', () => {
    const { type, press, palette, onSend } = show()
    type('/sum')
    press('Escape')
    expect(palette()).toBeNull()
    type('/summ')
    expect(palette()).toBeNull()
    press('Enter')
    expect(onSend).toHaveBeenCalledWith('/summ', undefined, undefined)
    type('')
    type('/')
    expect(palette()).toBeTruthy()
  })
})
