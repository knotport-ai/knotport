// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type * as RuntimeRpcCall from '@/runtime/rpc/calls/runtime-rpc-call'
import { BotSchema, type Bot } from '../../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  type DirectConversationView,
  type GroupBotMemberView,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import ContactChatPage from '../ContactChatPage'
import type { ContactView } from '../people-view-model'

const ME = AccountIdSchema.parse('acct_self')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const RIYA: ContactView = {
  id: AccountIdSchema.parse('acct_riya'),
  name: 'Riya Patel',
  handle: '@riya',
  face: { kind: 'generated', seed: 'seed-riya' },
  presence: { kind: 'online' },
  agentsAllowed: true
}
const OWN_BOT: Bot = BotSchema.parse({
  id: 'bot_superagent',
  hostId: LOCAL_EXECUTION_HOST_ID,
  name: 'Superagent',
  avatar: null,
  agent: 'claude',
  folder: 'superagent',
  folderWorkspaceId: 'fw-1',
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  createdAt: 1,
  updatedAt: 1
})

function member(botId: string, name: string, owner: typeof ME): GroupBotMemberView {
  return {
    kind: 'bot',
    botId: BotIdSchema.parse(botId),
    ownerAccountId: owner,
    invitedByAccountId: owner,
    displayName: name,
    avatarDescriptor: {
      source: 'generated',
      style: 'gaze-3d',
      seed: botId,
      rendererVersion: null,
      uploadedAsset: null,
      version: 1
    },
    agentKind: 'claude',
    accessScope: 'participant_conversations',
    mentionableBy: 'members',
    speakingMode: 'conversation',
    membershipState: 'active',
    hostOnline: true,
    joinedAt: '2026-12-08T00:00:00Z',
    leftAt: null
  }
}

const CONVERSATION: DirectConversationView = {
  id: CONV_ID,
  peerAccountId: RIYA.id,
  peerActive: true,
  botMembers: [
    member('bot_superagent', 'Superagent', ME),
    member('bot_research', 'Research', RIYA.id)
  ],
  latestSequence: 1,
  deliveredSequence: 1,
  readSequence: 1,
  peerDeliveredSequence: 1,
  peerReadSequence: 1,
  readOutboxSequence: 1,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: '2026-12-08T18:05:00.000Z'
}

const MESSAGE: MessageView = {
  clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0211'),
  conversationId: CONV_ID,
  serverId: null,
  serverSeq: 1,
  senderKind: 'person',
  senderId: RIYA.id,
  kind: 'text',
  body: 'Should we raise the price?',
  createdAt: '2026-12-08T18:01:00.000Z',
  state: 'read',
  failureReason: null
}

const CAPABILITIES_WITHOUT_DOCS = {
  version: 1,
  spaces: true,
  files: true,
  documents: false,
  shares: true,
  activity: true
}
const CAPABILITIES_WITH_DOCS = { ...CAPABILITIES_WITHOUT_DOCS, documents: true }

const mocks = vi.hoisted(() => ({
  send: vi.fn(async () => true),
  switchToPrivate: vi.fn(),
  documents: false,
  discuss: vi.fn(async (_target: unknown, _method: string, _params: unknown) => ({
    delegation: {}
  }))
}))

vi.mock('../use-people', () => ({
  usePeople: () => ({
    snapshot: {
      kind: 'ready' as const,
      accountId: ME,
      contacts: [RIYA],
      incoming: [],
      outgoing: [],
      blocked: [],
      selfProfile: null
    }
  })
}))
// One stable state, as the real hook keeps its references between renders.
const directChat = vi.hoisted((): { state: Record<string, unknown> | null } => ({ state: null }))
vi.mock('../use-direct-chat', () => ({
  useDirectChat: () => {
    directChat.state ??= {
      conversation: CONVERSATION,
      messages: [MESSAGE],
      reachable: true,
      registeredLocalBotIds: [OWN_BOT.id],
      botDirectorySync: 'ready',
      botDirectoryFailure: null,
      botDirectoryRetryAt: null,
      refreshBotDirectory: vi.fn(async () => true),
      botDirectoryOff: false,
      botDirectoryBlock: null,
      loadingInitial: false,
      loadingEarlier: false,
      hasMore: false,
      error: null,
      send: mocks.send,
      inviteOwnBot: vi.fn(async () => true),
      retry: vi.fn(),
      discard: vi.fn(),
      loadEarlier: vi.fn()
    }
    return directChat.state
  }
}))
const NO_RUNS: never[] = []
vi.mock('../use-chat-agent-runs', () => ({
  useChatAgentRuns: () => NO_RUNS,
  useChatEndedAgentRuns: () => NO_RUNS
}))
const NO_DELEGATIONS: never[] = []
vi.mock('../../conversations/use-conversation-delegations', () => ({
  useConversationDelegations: () => NO_DELEGATIONS
}))
const PRIVATE_MODE = {
  enabled: false,
  peerPrivateActive: false,
  switchToPrivate: () => mocks.switchToPrivate(),
  headerProps: {},
  paneProps: {}
}
vi.mock('../private-mode/use-private-mode-chat', () => ({
  usePrivateModeChat: () => PRIVATE_MODE
}))
const OWN_BOTS = [OWN_BOT]
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => OWN_BOTS,
  readBotAvatarPng: vi.fn(async () => null)
}))
vi.mock('@/lib/collaboration/use-collaboration-capabilities', () => ({
  useCollaborationCapabilities: () =>
    mocks.documents ? CAPABILITIES_WITH_DOCS : CAPABILITIES_WITHOUT_DOCS
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => {
  const actual = await original<typeof RuntimeRpcCall>()
  return {
    ...actual,
    callRuntimeRpc: (...args: Parameters<typeof actual.callRuntimeRpc>) =>
      args[1] === 'bots.discuss'
        ? mocks.discuss(args[0], args[1], args[2])
        : actual.callRuntimeRpc(...args)
  }
})

afterEach(() => {
  cleanup()
  mocks.send.mockClear()
  mocks.switchToPrivate.mockClear()
  mocks.discuss.mockClear()
  mocks.documents = false
  Reflect.deleteProperty(window, 'api')
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function renderDirectChat() {
  act(() =>
    useAppStore.setState({
      activeView: 'contact-chat',
      activeContactChat: { accountId: ME, personId: RIYA.id }
    })
  )
  render(
    <TooltipProvider>
      <ContactChatPage />
    </TooltipProvider>
  )
  const textbox = screen.getByRole('textbox')
  if (!('editor' in textbox) || !(textbox.editor instanceof Editor)) {
    throw new Error('The chat composer is not mounted.')
  }
  const editor = textbox.editor
  const type = (text: string) => {
    act(() => {
      editor.commands.clearContent()
      editor.view.dispatch(editor.state.tr.insertText(text))
    })
  }
  const press = async (key: string) => {
    await act(async () => {
      fireEvent.keyDown(textbox, { key })
    })
  }
  const palette = () =>
    document.querySelector<HTMLElement>('[data-focus-behavior="composer-suggestions"]')
  return { editor, type, press, palette }
}

describe('1:1 `/` commands', () => {
  it('lists the chat’s commands, with /private and without /invite', () => {
    const { type, palette } = renderDirectChat()
    type('/')
    const text = palette()?.textContent ?? ''
    for (const name of ['/ask', '/delegate', '/discuss', '/summarize', '/doc', '/private']) {
      expect(text).toContain(name)
    }
    expect(text).not.toContain('/invite')
    expect(text).toContain('This Chat')
    // Docs are off on this server, so /doc says so instead of doing something else.
    expect(text).toContain("Docs aren't on here")
  })

  it('sends /usr/local/bin as a message', async () => {
    const { type, press, palette } = renderDirectChat()
    type('/usr/local/bin')
    expect(palette()).toBeNull()
    await press('Enter')
    expect(mocks.send).toHaveBeenCalledWith('/usr/local/bin', undefined, undefined)
  })

  it('switches to Private mode for /private without sending anything', async () => {
    const { type, press, editor } = renderDirectChat()
    type('/priv')
    await press('Enter')
    expect(mocks.switchToPrivate).toHaveBeenCalledOnce()
    expect(mocks.send).not.toHaveBeenCalled()
    expect(editor.getText()).toBe('')
  })

  it('opens a discussion between your Bot and theirs for /discuss', async () => {
    const { type, press, palette } = renderDirectChat()
    type('/discuss Pricing')
    expect(palette()?.textContent).toContain('Superagent ↔ Research')
    expect(palette()?.textContent).toContain('Yours and Riya Patel’s')
    await press('Enter')
    expect(mocks.discuss).toHaveBeenCalledWith(expect.anything(), 'bots.discuss', {
      fromBotId: 'bot_superagent',
      toBotId: 'bot_research',
      conversationId: CONV_ID,
      topic: 'Pricing'
    })
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('waits for a topic before /discuss runs', async () => {
    const { type, press, palette } = renderDirectChat()
    type('/discuss ')
    expect(palette()?.textContent).toContain('Type a topic, then press Enter')
    await press('Enter')
    expect(mocks.discuss).not.toHaveBeenCalled()
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('shows a /summarize recap only to you until you post it', async () => {
    const summarizeConversation = vi.fn(async () => ({
      ok: true,
      text: '- Riya asked about pricing\nOpen questions:\n- Raise it?',
      botName: 'Superagent'
    }))
    const { type, press } = renderDirectChat()
    Object.assign(window, { api: { chat: { summarizeConversation } } })
    type('/summarize')
    await press('Enter')
    expect(summarizeConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONV_ID,
        messages: [{ author: 'Riya Patel', text: 'Should we raise the price?' }]
      })
    )
    expect(screen.getByText('Only you can see this')).toBeTruthy()
    expect(mocks.send).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Post to chat' }))
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
      '- Riya asked about pricing\nOpen questions:\n- Raise it?'
    )
  })
})
