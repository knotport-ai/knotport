// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Editor } from '@tiptap/core'
import { useSyncExternalStore } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type * as BotCatalogSnapshot from '@/lib/bot-catalog-snapshot'
import type * as BotHostRefresh from '@/lib/bot-host-refresh'
import type * as PreviewBotPeopleAccess from '../bots/PreviewBotPeopleAccess'
import type {
  BotDirectoryBlock,
  BotDirectoryView
} from '../../../../shared/conversations/bot-host-wire'
import { BotSchema, type Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  BotIdSchema,
  ConversationIdSchema,
  type ActiveAgentRunView,
  type BotId,
  type DirectConversationView,
  type EndedAgentRunView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import ContactChatPage from './ContactChatPage'
import type { ContactView } from './people-view-model'

const ME_ID = AccountIdSchema.parse('acct_self')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')

const BASE_CONTACT: ContactView = {
  id: AccountIdSchema.parse('acct_riya'),
  name: 'Riya Patel',
  handle: '@riya',
  face: { kind: 'generated', seed: 'seed-riya' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

const FIXED_STARTED_AT = 1_765_216_800_000

function makeLocalBot(id: string, name: string): Bot {
  return BotSchema.parse({
    id,
    hostId: LOCAL_EXECUTION_HOST_ID,
    name,
    avatar: null,
    agent: 'claude',
    folder: id,
    folderWorkspaceId: 'fw-1',
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    createdAt: FIXED_STARTED_AT,
    updatedAt: FIXED_STARTED_AT
  })
}

const mockDirectChatState: {
  conversation: DirectConversationView | null
  messages: MessageView[]
  reachable: boolean
  registeredLocalBotIds: readonly BotId[]
  botDirectorySync: BotDirectoryView['syncState']
  botDirectoryFailure: BotDirectoryView['failure']
  botDirectoryRetryAt: BotDirectoryView['retryAt']
  refreshBotDirectory: ReturnType<typeof vi.fn>
  botDirectoryOff: boolean
  botDirectoryBlock: BotDirectoryBlock | null
  loadingInitial: boolean
  loadingEarlier: boolean
  hasMore: boolean
  error: string | null
  send: ReturnType<typeof vi.fn>
  inviteOwnBot: ReturnType<typeof vi.fn>
  retry: ReturnType<typeof vi.fn>
  discard: ReturnType<typeof vi.fn>
  loadEarlier: ReturnType<typeof vi.fn>
} = {
  conversation: null,
  messages: [],
  reachable: true,
  registeredLocalBotIds: [],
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
  send: vi.fn(async () => true),
  inviteOwnBot: vi.fn(async () => true),
  retry: vi.fn(),
  discard: vi.fn(),
  loadEarlier: vi.fn()
}

const mockActiveRuns: { value: ActiveAgentRunView[] } = {
  value: []
}
const mockEndedRuns: { value: EndedAgentRunView[] } = {
  value: []
}

vi.mock('./use-people', () => ({
  usePeople: () => ({
    snapshot: {
      kind: 'ready' as const,
      accountId: ME_ID,
      contacts: [BASE_CONTACT],
      incoming: [],
      outgoing: [],
      blocked: [],
      selfProfile: null
    }
  })
}))

const directChatListeners = new Set<() => void>()
let directChatVersion = 0
function notifyDirectChatChange(): void {
  directChatVersion += 1
  directChatListeners.forEach((fn) => fn())
}

vi.mock('./use-direct-chat', () => ({
  useDirectChat: () => {
    useSyncExternalStore(
      (listener) => {
        directChatListeners.add(listener)
        return () => directChatListeners.delete(listener)
      },
      () => directChatVersion
    )
    return { ...mockDirectChatState }
  }
}))

vi.mock('./use-chat-agent-runs', () => ({
  useChatAgentRuns: () => mockActiveRuns.value,
  useChatEndedAgentRuns: () => mockEndedRuns.value
}))

vi.mock('../conversations/use-conversation-delegations', () => ({
  useConversationDelegations: () => []
}))

vi.mock('./private-mode/use-private-mode-chat', () => ({
  usePrivateModeChat: () => ({
    enabled: false,
    peerPrivateActive: false,
    switchToPrivate: vi.fn(),
    headerProps: {},
    paneProps: {}
  })
}))

const catalog = vi.hoisted(() => ({
  status: 'ready',
  refresh: vi.fn(async () => {})
}))

vi.mock('@/lib/bot-catalog-snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalogSnapshot>()),
  readLocalBotCatalogStatus: () => catalog.status
}))

vi.mock('@/lib/bot-host-refresh', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHostRefresh>()),
  refreshLocalBotsForMention: catalog.refresh
}))

const mockOwnBots: { value: Bot[] } = { value: [] }
let mockPreviewEnrollment: BotDirectoryView['previewEnrollment']

vi.mock('../bots/PreviewBotPeopleAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof PreviewBotPeopleAccess>()
  return { ...actual, usePreviewBotEnrollment: () => mockPreviewEnrollment }
})

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mockOwnBots.value,
  readBotAvatarPng: vi.fn(async () => null)
}))

afterEach(() => {
  cleanup()
  mockDirectChatState.conversation = null
  mockDirectChatState.botDirectorySync = 'ready'
  mockDirectChatState.botDirectoryBlock = null
  mockDirectChatState.botDirectoryOff = false
  mockDirectChatState.botDirectoryFailure = null
  mockDirectChatState.botDirectoryRetryAt = null
  mockDirectChatState.refreshBotDirectory.mockClear()
  mockDirectChatState.refreshBotDirectory.mockReset()
  mockDirectChatState.refreshBotDirectory.mockImplementation(async () => true)
  catalog.status = 'ready'
  catalog.refresh.mockClear()
  mockDirectChatState.messages = []
  mockDirectChatState.registeredLocalBotIds = []
  mockDirectChatState.send.mockClear()
  mockActiveRuns.value = []
  mockEndedRuns.value = []
  mockOwnBots.value = []
  mockPreviewEnrollment = undefined
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('offers the original Bot in both mention popups only while its route is admitted', async () => {
  const botId = BotIdSchema.parse('existing-original-bot')
  mockOwnBots.value = [makeLocalBot(botId, 'Original Bot')]
  mockPreviewEnrollment = {
    admittedIds: [],
    localIds: [],
    retiredIds: [],
    removableIds: [],
    inspection: { sameHostIds: [], accountHostedBots: [] }
  }
  const container = renderDirectChat()
  const getOption = () =>
    screen
      .getByTestId('direct-chat-bot-mention-picker')
      .querySelector(`[data-direct-bot-option="${botId}"]`)
  const textbox = screen.getByRole('textbox')
  if (!('editor' in textbox) || !(textbox.editor instanceof Editor)) {
    throw new Error('The chat composer is not mounted.')
  }
  const editor = textbox.editor
  act(() => {
    editor.view.dispatch(editor.state.tr.insertText('@'))
  })
  fireEvent.compositionStart(textbox)
  expect(screen.queryByTestId('direct-chat-bot-mention-picker')).toBeNull()
  fireEvent.compositionEnd(textbox)
  expect(getOption()).toBeNull()
  expect(
    screen.getByText(
      'Unavailable here. Use its original installation or ask its owner to invite it.'
    )
  ).toBeTruthy()

  act(() => {
    mockDirectChatState.registeredLocalBotIds = [botId]
    notifyDirectChatChange()
  })
  const pickAndSend = async () => {
    const option = getOption()
    expect(option).toBeTruthy()
    if (option) {
      fireEvent.click(option)
    }
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText('hi'))
    })
    expect(screen.queryByTestId('direct-chat-bot-mention-picker')).toBeNull()
    const permission = container.querySelector('[data-bot-permission-choice="members"]')
    if (permission) {
      fireEvent.click(permission)
    }
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send message' })))
  }
  await pickAndSend()
  fireEvent.click(screen.getByRole('button', { name: 'Mention' }))
  await pickAndSend()
  expect(mockDirectChatState.send).toHaveBeenCalledTimes(2)
  for (const [, mentions] of mockDirectChatState.send.mock.calls) {
    expect(mentions).toMatchObject([{ kind: 'bot', botId }])
  }
  expect(mockDirectChatState.inviteOwnBot).not.toHaveBeenCalled()

  act(() => {
    mockDirectChatState.registeredLocalBotIds = []
    notifyDirectChatChange()
  })
  fireEvent.click(screen.getByRole('button', { name: 'Mention' }))
  expect(getOption()).toBeNull()
  expect(
    screen.getByText(
      'Unavailable here. Use its original installation or ask its owner to invite it.'
    )
  ).toBeTruthy()
})

function renderDirectChat() {
  mockDirectChatState.conversation = {
    id: CONV_ID,
    peerAccountId: BASE_CONTACT.id,
    peerActive: true,
    botMembers: [],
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
  act(() =>
    useAppStore.setState({
      activeView: 'contact-chat',
      activeContactChat: { accountId: ME_ID, personId: BASE_CONTACT.id }
    })
  )
  const { container } = render(
    <TooltipProvider>
      <ContactChatPage />
    </TooltipProvider>
  )
  return container
}

function openBareMention() {
  renderDirectChat()
  const textbox = screen.getByRole('textbox')
  if (!('editor' in textbox) || !(textbox.editor instanceof Editor)) {
    throw new Error('Missing composer')
  }
  const editor = textbox.editor
  // The page retains drafts across mounts for the same contact.
  act(() => {
    editor.commands.clearContent()
    editor.view.dispatch(editor.state.tr.insertText('@'))
  })
}

const emptyMessage = 'No bots are available in this conversation.'

it('shows empty only after both reads succeeded, without re-registering', () => {
  openBareMention()
  expect(screen.getByText(emptyMessage)).toBeTruthy()
  expect(mockDirectChatState.refreshBotDirectory).not.toHaveBeenCalled()
  expect(catalog.refresh).not.toHaveBeenCalled()
})

it('refreshes when a ready directory omits local bots', () => {
  mockOwnBots.value = [makeLocalBot('test-bot', 'Test Bot')]
  openBareMention()
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenCalledWith(false)
  expect(screen.queryByText(emptyMessage)).toBeNull()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
})

it('shows progress while a sync is in flight without requesting another one', () => {
  mockDirectChatState.botDirectorySync = 'syncing'
  openBareMention()
  expect(screen.getByText('Syncing your bots…')).toBeTruthy()
  expect(screen.queryByText(emptyMessage)).toBeNull()
  expect(mockDirectChatState.refreshBotDirectory).not.toHaveBeenCalled()
})

it('requests one pass for an unstarted directory, offers retry and recovers without retyping', async () => {
  const id = BotIdSchema.parse('test-bot')
  mockOwnBots.value = [makeLocalBot(id, 'Test Bot')]
  mockDirectChatState.botDirectorySync = 'idle'
  openBareMention()
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenCalledWith(false)
  mockDirectChatState.botDirectorySync = 'syncing'
  act(notifyDirectChatChange)
  // The main process already scheduled its own retry: the picker must not add another request.
  mockDirectChatState.botDirectorySync = 'failed'
  mockDirectChatState.botDirectoryFailure = 'network'
  mockDirectChatState.botDirectoryRetryAt = Date.now() + 2_000
  act(notifyDirectChatChange)
  expect(screen.getByText('Couldn’t sync bots. Check your connection.')).toBeTruthy()
  expect(screen.queryByText(emptyMessage)).toBeNull()
  expect(screen.queryByText('@Test Bot')).toBeNull()
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenCalledOnce()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  })
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenLastCalledWith(true)
  mockDirectChatState.registeredLocalBotIds = [id]
  mockDirectChatState.botDirectorySync = 'ready'
  mockDirectChatState.botDirectoryFailure = null
  act(notifyDirectChatChange)
  expect(screen.getByText('@Test Bot')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
})

it('preserves the host block and never offers an unregistered bot', async () => {
  mockOwnBots.value = [makeLocalBot('test-bot', 'Test Bot')]
  mockDirectChatState.botDirectorySync = 'failed'
  mockDirectChatState.botDirectoryBlock = 'host'
  mockDirectChatState.botDirectoryFailure = 'host_mismatch'
  openBareMention()
  expect(screen.getByText(/Some bots are linked to another computer/)).toBeTruthy()
  expect(screen.queryByText('@Test Bot')).toBeNull()
  expect(screen.queryByText(emptyMessage)).toBeNull()
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenCalledWith(false)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  })
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenCalledWith(true)
})

it('shows a failed catalog read and retries just the local host', async () => {
  catalog.status = 'failed'
  openBareMention()
  expect(screen.getByText('Couldn’t load bots on this computer.')).toBeTruthy()
  expect(screen.queryByText(emptyMessage)).toBeNull()
  expect(catalog.refresh).toHaveBeenCalledWith(false)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  })
  expect(catalog.refresh).toHaveBeenCalledWith(true)
  expect(mockDirectChatState.refreshBotDirectory).not.toHaveBeenCalled()
})

it('loads a pending catalog without claiming there are no bots', () => {
  catalog.status = 'pending'
  openBareMention()
  expect(screen.getByText('Loading bots…')).toBeTruthy()
  expect(screen.queryByText(emptyMessage)).toBeNull()
  expect(catalog.refresh).toHaveBeenCalledWith(false)
})

it('does not attempt registration on a disabled host', () => {
  mockDirectChatState.botDirectorySync = 'failed'
  mockDirectChatState.botDirectoryOff = true
  mockDirectChatState.botDirectoryFailure = 'sync_disabled'
  openBareMention()
  expect(screen.getByText(/This computer does not register its bots/)).toBeTruthy()
  expect(screen.queryByText(emptyMessage)).toBeNull()
  expect(mockDirectChatState.refreshBotDirectory).not.toHaveBeenCalled()
})

it('never shows a failure for a directory that has not reported yet, even when the request is dropped', async () => {
  const id = BotIdSchema.parse('test-bot')
  mockOwnBots.value = [makeLocalBot(id, 'Test Bot')]
  // Cold start: the chat snapshot is not ready, so the bridge cannot deliver the request.
  mockDirectChatState.refreshBotDirectory.mockResolvedValue(false)
  mockDirectChatState.botDirectorySync = 'idle'
  openBareMention()
  await act(async () => {})
  expect(screen.getByText('Syncing your bots…')).toBeTruthy()
  expect(screen.queryByText('Couldn’t sync bots with People.')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  // The main process finishes its own startup pass; the picker follows without any input.
  mockDirectChatState.botDirectorySync = 'syncing'
  act(notifyDirectChatChange)
  expect(screen.getByText('Syncing your bots…')).toBeTruthy()
  mockDirectChatState.registeredLocalBotIds = [id]
  mockDirectChatState.botDirectorySync = 'ready'
  act(notifyDirectChatChange)
  expect(screen.getByText('@Test Bot')).toBeTruthy()
  expect(screen.queryByRole('status')).toBeNull()
})

it('shows the self-healing notice while the main process retries and recovers on its own', () => {
  const id = BotIdSchema.parse('test-bot')
  mockOwnBots.value = [makeLocalBot(id, 'Test Bot')]
  mockDirectChatState.botDirectorySync = 'failed'
  mockDirectChatState.botDirectoryFailure = 'unknown'
  mockDirectChatState.botDirectoryRetryAt = Date.now() + 2_000
  openBareMention()
  expect(screen.getByText('Couldn’t sync bots yet. Retrying…')).toBeTruthy()
  expect(screen.queryByText('Couldn’t sync bots with People.')).toBeNull()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  expect(mockDirectChatState.refreshBotDirectory).not.toHaveBeenCalled()
  mockDirectChatState.botDirectorySync = 'syncing'
  act(notifyDirectChatChange)
  mockDirectChatState.registeredLocalBotIds = [id]
  mockDirectChatState.botDirectorySync = 'ready'
  mockDirectChatState.botDirectoryFailure = null
  mockDirectChatState.botDirectoryRetryAt = null
  act(notifyDirectChatChange)
  expect(screen.getByText('@Test Bot')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
})

it('asks for one pass after a failure nobody is retrying, without looping on repeated snapshots', async () => {
  mockOwnBots.value = [makeLocalBot('test-bot', 'Test Bot')]
  mockDirectChatState.botDirectorySync = 'failed'
  mockDirectChatState.botDirectoryFailure = 'unknown'
  mockDirectChatState.botDirectoryRetryAt = null
  openBareMention()
  expect(screen.getByText('Couldn’t sync bots with People.')).toBeTruthy()
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenCalledOnce()
  act(notifyDirectChatChange)
  act(notifyDirectChatChange)
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenCalledOnce()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  })
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenLastCalledWith(true)
  expect(mockDirectChatState.refreshBotDirectory).toHaveBeenCalledTimes(2)
})

it('follows a re-login churn from off to ready without leaving a stale banner', () => {
  const id = BotIdSchema.parse('test-bot')
  mockOwnBots.value = [makeLocalBot(id, 'Test Bot')]
  mockDirectChatState.registeredLocalBotIds = [id]
  openBareMention()
  expect(screen.getByText('@Test Bot')).toBeTruthy()
  // Token refresh: People signs out and back in, so the directory passes through idle and syncing.
  mockDirectChatState.registeredLocalBotIds = []
  mockDirectChatState.botDirectorySync = 'idle'
  act(notifyDirectChatChange)
  expect(screen.getByText('Syncing your bots…')).toBeTruthy()
  mockDirectChatState.botDirectorySync = 'syncing'
  act(notifyDirectChatChange)
  mockDirectChatState.registeredLocalBotIds = [id]
  mockDirectChatState.botDirectorySync = 'ready'
  act(notifyDirectChatChange)
  expect(screen.getByText('@Test Bot')).toBeTruthy()
  expect(screen.queryByRole('status')).toBeNull()
})
