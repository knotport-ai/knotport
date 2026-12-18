// @vitest-environment happy-dom
import { reserveStructuredAgentSessionSend } from '../native-chat/session/structured/delivery/structured-agent-session-message-sender'
import { getStructuredAgentSessionPendingSends } from '../native-chat/session/structured/delivery/structured-agent-session-pending-sends'
import { pendingConversationContext } from './pending-conversation-context'
import { readNativeChatComposerDraft } from '../native-chat/drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '../native-chat/drafts/native-chat-draft-scope'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import ContactChatTabStrip from '@/components/people/ContactChatTabStrip'
import UnifiedGroupChatTabStrip from '@/components/bots/UnifiedGroupChatTabStrip'
import { useAppStore } from '@/store'
import {
  clearPersistedConversationAssociatedTabs,
  conversationOriginKey
} from '@/store/slices/ui/conversation-associated-tabs'
import { clearPersistedConversationThreads } from '@/store/slices/ui/conversation-threads'
import { chatTabId } from '@/components/tab-bar/strip/ChatTabStrip'
import * as RimFlash from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  clearConversationContextSnapshots,
  registerConversationContextSnapshot
} from './conversation-context-snapshot'

const ME_ID = AccountIdSchema.parse('acct_self')
const RIYA_ID = AccountIdSchema.parse('acct_riya')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455')
const BOT_ID = BotIdSchema.parse('bot_nextknotport')

const launchAgentMock = vi.fn()

vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome: (args: unknown) => launchAgentMock(args)
}))

vi.mock('@/components/people/use-people', () => ({
  usePeople: () => ({
    snapshot: {
      kind: 'ready' as const,
      accountId: ME_ID,
      contacts: [
        {
          id: RIYA_ID,
          name: 'Riya Patel',
          handle: '@riya',
          face: { kind: 'generated' as const, seed: 'seed-riya' },
          presence: { kind: 'online' as const },
          agentsAllowed: true
        }
      ],
      incoming: [],
      outgoing: [],
      blocked: [],
      selfProfile: null
    }
  })
}))

const SAMPLE_GROUP: GroupConversationView = {
  id: GROUP_ID,
  kind: 'group',
  title: 'C UFishAI & nextknotport',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  members: [
    {
      kind: 'person',
      accountId: ME_ID,
      displayName: 'Sam York',
      avatarUrl: null,
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-08T18:00:00Z',
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_ID,
      ownerAccountId: ME_ID,
      invitedByAccountId: ME_ID,
      displayName: 'nextknotport',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: BOT_ID,
        rendererVersion: 'gaze-3d-v1',
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'antigravity',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'conversation',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: '2026-12-08T18:00:00Z',
      leftAt: null
    }
  ],
  latestSequence: 1,
  deliveredSequence: 1,
  readSequence: 1,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-08T18:00:00Z'
}

vi.mock('@/components/bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({
    accountId: ME_ID,
    reachable: true,
    groups: [SAMPLE_GROUP]
  })
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  readBots: () => []
}))

const SAMPLE_MESSAGE: MessageView = {
  clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef1'),
  serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef2'),
  conversationId: GROUP_ID,
  serverSeq: 1,
  senderId: RIYA_ID,
  senderKind: 'person',
  kind: 'text',
  body: 'Can we check the release checklist before Friday?',
  createdAt: '2026-12-08T18:01:00.000Z',
  state: 'sent',
  failureReason: null
}

beforeEach(() => {
  clearPersistedConversationAssociatedTabs()
  clearPersistedConversationThreads()
  clearConversationContextSnapshots()
  launchAgentMock.mockReset()
  let counter = 0
  launchAgentMock.mockImplementation(() => {
    counter += 1
    return {
      surface: { kind: 'local-chat', tabId: `agent-session:sess-${counter}` },
      pasteDraftAfterLaunch: false,
      structuredSettlement: Promise.resolve({
        kind: 'structured',
        sessionId: `sess-${counter}`
      })
    }
  })
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  clearPersistedConversationAssociatedTabs()
  clearPersistedConversationThreads()
  clearConversationContextSnapshots()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('People DM & Group chat unified + tab menu and session-associated tabs', () => {
  it('renders Bot-style + menu in People DM with Inherit chat context vs Start fresh toggle and attaches tabs to the DM tab strip', async () => {
    const origin = { kind: 'people' as const, accountId: ME_ID, originId: RIYA_ID }
    const originKey = conversationOriginKey(origin)
    registerConversationContextSnapshot({
      origin,
      title: 'Riya Patel',
      conversationId: GROUP_ID,
      peerName: 'Riya Patel',
      messages: [SAMPLE_MESSAGE],
      updatedAt: Date.parse(SAMPLE_MESSAGE.createdAt)
    })

    act(() => {
      useAppStore.getState().openContactChat({ accountId: ME_ID, personId: RIYA_ID })
    })

    const view = render(
      <TooltipProvider>
        <ContactChatTabStrip />
      </TooltipProvider>
    )

    const addButton = view.baseElement.querySelector('[data-chat-tab-strip-add]')!
    expect(addButton).not.toBeNull()

    await act(async () => {
      fireEvent.pointerDown(addButton, { button: 0, ctrlKey: false })
      fireEvent.click(addButton)
    })

    // Menu shows search input, Inherit chat context (default ON), Start fresh, agent launches, and tool strip.
    const menu = view.baseElement.querySelector('[data-conversation-new-tab-menu]')!
    expect(menu).not.toBeNull()
    expect(menu.querySelector('[data-conversation-new-tab-search]')).not.toBeNull()
    const toggle = menu.querySelector('[data-context-inheritance-toggle]')!
    expect(toggle.getAttribute('data-context-mode')).toBe('inherit')
    expect(menu.textContent).toContain('Inherit chat context')
    expect(menu.textContent).toContain('Start fresh')
    expect(menu.textContent).toContain('New chat')
    expect(menu.querySelector('[data-conversation-launch-tool="terminal"]')).not.toBeNull()
    expect(menu.querySelector('[data-conversation-launch-tool="browser"]')).not.toBeNull()
    expect(menu.querySelector('[data-conversation-launch-tool="markdown"]')).not.toBeNull()

    // Inheriting a DM opens an empty chat and keeps the snapshot outside the draft.
    const primaryLaunch = menu.querySelector('[data-conversation-launch-primary]')!
    await act(async () => {
      fireEvent.click(primaryLaunch)
    })

    expect(launchAgentMock).toHaveBeenCalledTimes(1)
    const firstCall = launchAgentMock.mock.calls[0]![0] as { prompt?: string; activate?: boolean }
    expect(firstCall.activate).toBe(false)
    expect(firstCall.prompt).toBeUndefined()
    expect(readNativeChatComposerDraft(structuredAgentSessionDraftScopeKey('sess-1')).text).toBe('')
    const context = pendingConversationContext('sess-1')
    expect(context?.prompt).toContain('Inherited context from People DM with Riya Patel')
    expect(context?.prompt).toContain(SAMPLE_MESSAGE.body)
    expect(pendingConversationContext('other-session')).toBeUndefined()
    context?.submitted(Promise.resolve('returned'))
    expect(pendingConversationContext('sess-1')).toBeUndefined()
    await Promise.resolve()
    expect(pendingConversationContext('sess-1')?.prompt).toBe(context?.prompt)

    const afterInherit = useAppStore.getState()
    expect(afterInherit.activeView).toBe('contact-chat')
    const attached = afterInherit.conversationAssociatedTabsByKey[originKey] ?? []
    expect(attached).toHaveLength(1)
    expect(attached[0]!.inheritedContext).toBe(true)
    expect(afterInherit.activeAssociatedTabByConversation[originKey]).toBe(attached[0]!.id)

    // The associated tab appears directly inside the People DM top tab strip.
    expect(view.baseElement.querySelectorAll('[data-chat-tab-associated="true"]')).toHaveLength(1)

    // Re-open '+' menu, switch toggle to Start fresh, and launch Codex -> zero inherited context!
    await act(async () => {
      fireEvent.pointerDown(addButton, { button: 0, ctrlKey: false })
      fireEvent.click(addButton)
    })
    const freshOption = view.baseElement.querySelector('[data-context-mode-option="fresh"]')!
    await act(async () => {
      fireEvent.click(freshOption)
    })
    expect(
      view.baseElement
        .querySelector('[data-context-inheritance-toggle]')
        ?.getAttribute('data-context-mode')
    ).toBe('fresh')

    const codexLaunch = view.baseElement.querySelector('[data-conversation-launch-agent="codex"]')!
    expect(codexLaunch).not.toBeNull()
    await act(async () => {
      fireEvent.click(codexLaunch)
    })

    expect(launchAgentMock).toHaveBeenCalledTimes(2)
    const secondCall = launchAgentMock.mock.calls[1]![0] as { agent: string; prompt?: string }
    expect(secondCall.agent).toBe('codex')
    expect(secondCall.prompt).toBeUndefined()

    const afterFresh = useAppStore.getState()
    const attachedTwo = afterFresh.conversationAssociatedTabsByKey[originKey] ?? []
    expect(attachedTwo).toHaveLength(2)
    expect(attachedTwo[1]!.inheritedContext).toBe(false)
    expect(pendingConversationContext('sess-1')).toBeUndefined()
    expect(pendingConversationContext('sess-2')).toBeUndefined()
    expect(view.baseElement.querySelectorAll('[data-chat-tab-associated="true"]')).toHaveLength(2)

    // Rename & close associated tab smoothly.
    act(() => {
      useAppStore
        .getState()
        .renameConversationAssociatedTab(originKey, attachedTwo[1]!.id, 'Release Audit')
    })
    expect(screen.getByText('Release Audit')).toBeTruthy()

    act(() => {
      useAppStore.getState().closeConversationAssociatedTab(originKey, attachedTwo[1]!.id)
    })
    expect(useAppStore.getState().conversationAssociatedTabsByKey[originKey]).toHaveLength(1)
  })

  it('renders Bot-style + menu in Group chat and attaches launched agent tabs directly to the Group tab strip', async () => {
    const origin = {
      kind: 'group' as const,
      accountId: ME_ID,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const originKey = conversationOriginKey(origin)
    registerConversationContextSnapshot({
      origin,
      title: SAMPLE_GROUP.title,
      conversationId: GROUP_ID,
      messages: [SAMPLE_MESSAGE],
      members: SAMPLE_GROUP.members,
      botMembers: SAMPLE_GROUP.botMembers,
      updatedAt: Date.parse(SAMPLE_MESSAGE.createdAt)
    })

    act(() => {
      useAppStore.getState().openGroupChat({ accountId: ME_ID, conversationId: GROUP_ID })
    })

    const view = render(
      <TooltipProvider>
        <UnifiedGroupChatTabStrip />
      </TooltipProvider>
    )

    const addButton = view.baseElement.querySelector('[data-chat-tab-strip-add]')!
    await act(async () => {
      fireEvent.pointerDown(addButton, { button: 0, ctrlKey: false })
      fireEvent.click(addButton)
    })

    const menu = view.baseElement.querySelector('[data-conversation-new-tab-menu]')!
    expect(menu).not.toBeNull()
    expect(menu.textContent).toContain('Inherit chat context')
    expect(menu.textContent).toContain('Start fresh')

    const claudeLaunch = menu.querySelector('[data-conversation-launch-agent="claude"]')!
    await act(async () => {
      fireEvent.click(claudeLaunch)
    })

    expect(launchAgentMock).toHaveBeenCalledTimes(1)
    const call = launchAgentMock.mock.calls[0]![0] as { agent: string; prompt?: string }
    expect(call.agent).toBe('claude')
    expect(call.prompt).toBeUndefined()
    expect(readNativeChatComposerDraft(structuredAgentSessionDraftScopeKey('sess-1')).text).toBe('')
    const context = pendingConversationContext('sess-1')
    expect(context?.prompt).toContain('Inherited context from Group "C UFishAI & nextknotport"')
    expect(context?.prompt).toContain(SAMPLE_MESSAGE.body)
    const sessionId = 'sess-1'
    const text = 'Review this checklist.'
    const opening = reserveStructuredAgentSessionSend({ sessionId, text })
    const first = getStructuredAgentSessionPendingSends(sessionId)[0]!
    expect(first.body.blocks).toEqual([{ type: 'text', text }])
    expect(first.body.inheritedContext).toBe(context?.prompt)
    const create = opening?.create({ kind: 'local' })
    expect(create?.message.body.inheritedContext).toBe(context?.prompt)
    create?.settle({
      kind: 'recorded',
      submission: {
        clientMessageId: first.clientMessageId,
        fence: 1,
        payloadFingerprint: 'opening',
        dispatchState: 'accepted',
        providerItemId: null,
        reason: null,
        submittedAt: 1,
        resolvedAt: 2
      }
    })
    await opening?.outcome
    const next = reserveStructuredAgentSessionSend({ sessionId, text: 'Any other concerns?' })
    expect(next).not.toBeNull()
    expect(
      getStructuredAgentSessionPendingSends(sessionId).at(-1)?.body.inheritedContext
    ).toBeUndefined()
    next?.release()
    expect(pendingConversationContext(sessionId)).toBeUndefined()

    const state = useAppStore.getState()
    expect(state.activeView).toBe('group-chat')
    expect(state.conversationAssociatedTabsByKey[originKey]).toHaveLength(1)
    expect(view.baseElement.querySelectorAll('[data-chat-tab-associated="true"]')).toHaveLength(1)
  })

  it('returns to main DM tab when clicking primary ContactChatTabStrip tab from a Discussion tab, switches between thread/associated tabs, closes thread tabs cleanly, and flashes rim only when main tab is already active', () => {
    const flashSpy = vi.spyOn(RimFlash, 'flashConversationPaneRim')
    const origin = { kind: 'people' as const, accountId: ME_ID, originId: RIYA_ID }
    const originKey = conversationOriginKey(origin)

    let threadId = ''
    act(() => {
      useAppStore.getState().openContactChat({ accountId: ME_ID, personId: RIYA_ID })
      const thread = useAppStore.getState().openMessageDiscussion(origin, {
        messageId: 'msg-anchor-1',
        authorName: 'Riya Patel',
        snippet: 'Check **kordi.ai** docs'
      })
      threadId = thread.id
      useAppStore.getState().attachConversationTab(
        {
          id: 'assoc-dm-1',
          originKind: 'people',
          accountId: ME_ID,
          originId: RIYA_ID,
          conversationId: null,
          kind: 'agent-chat',
          title: 'Agent helper',
          worktreeId: 'wt-1',
          tabId: 'tab-1',
          sessionId: 'sess-1',
          agent: 'claude',
          botId: null,
          botHostId: null,
          botName: null,
          source: 'new-chat',
          inheritedContext: true,
          createdAt: 1,
          updatedAt: 1
        },
        { activate: false }
      )
    })

    const view = render(
      <TooltipProvider>
        <ContactChatTabStrip />
      </TooltipProvider>
    )

    // Thread tab is active initially.
    expect(useAppStore.getState().activeConversationThreadByKey[originKey]).toBe(threadId)
    const primaryTab = view.baseElement.querySelector<HTMLElement>(`[id="${chatTabId(RIYA_ID)}"]`)!
    expect(primaryTab).not.toBeNull()
    expect(primaryTab.getAttribute('aria-selected')).toBe('false')

    // Clicking primary DM tab switches back to main transcript without flashing rim.
    flashSpy.mockClear()
    fireEvent.mouseDown(primaryTab, { button: 0 })
    fireEvent.click(primaryTab, { detail: 1 })
    expect(useAppStore.getState().activeConversationThreadByKey[originKey]).toBeNull()
    expect(useAppStore.getState().activeAssociatedTabByConversation[originKey]).toBeNull()
    expect(primaryTab.getAttribute('aria-selected')).toBe('true')
    expect(flashSpy).not.toHaveBeenCalled()

    // Clicking primary DM tab again when ALREADY active triggers pane-focus-rim-flash.
    fireEvent.mouseDown(primaryTab, { button: 0 })
    fireEvent.click(primaryTab, { detail: 1 })
    expect(flashSpy).toHaveBeenCalledWith(originKey)

    // Activate associated tab, then click Discussion thread tab -> clears associated tab and activates thread.
    const assocTab = view.baseElement.querySelector<HTMLElement>(
      `[id="${chatTabId('assoc:assoc-dm-1')}"]`
    )!
    const threadTab = view.baseElement.querySelector<HTMLElement>(
      `[id="${chatTabId(`thread:${threadId}`)}"]`
    )!
    expect(assocTab).not.toBeNull()
    expect(threadTab).not.toBeNull()
    fireEvent.mouseDown(assocTab, { button: 0 })
    fireEvent.click(assocTab, { detail: 1 })
    expect(useAppStore.getState().activeAssociatedTabByConversation[originKey]).toBe('assoc-dm-1')
    expect(useAppStore.getState().activeConversationThreadByKey[originKey]).toBeNull()

    fireEvent.click(threadTab, { detail: 1 })
    expect(useAppStore.getState().activeAssociatedTabByConversation[originKey]).toBeNull()
    expect(useAppStore.getState().activeConversationThreadByKey[originKey]).toBe(threadId)

    // Closing the active Discussion tab via its close button returns to main DM tab while keeping the thread persisted.
    const threadPill = threadTab.closest<HTMLElement>('[data-chat-tab-associated="true"]')!
    const closeBtn = threadPill.querySelector<HTMLButtonElement>('[data-tab-close-button]')!
    fireEvent.click(closeBtn)
    expect(useAppStore.getState().activeConversationThreadByKey[originKey]).toBeNull()
    expect(useAppStore.getState().conversationThreadsByKey[originKey]).toHaveLength(1)
    expect(primaryTab.getAttribute('aria-selected')).toBe('true')

    flashSpy.mockRestore()
  })

  it('renders Discussion tabs in UnifiedGroupChatTabStrip, returns cleanly to main Group tab, and preserves rim flash only when main tab is already active', () => {
    const flashSpy = vi.spyOn(RimFlash, 'flashConversationPaneRim')
    const origin = {
      kind: 'group' as const,
      accountId: ME_ID,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const originKey = conversationOriginKey(origin)

    let threadId = ''
    act(() => {
      useAppStore.getState().openGroupChat({ accountId: ME_ID, conversationId: GROUP_ID })
      const thread = useAppStore.getState().openMessageDiscussion(origin, {
        messageId: 'grp-anchor-1',
        authorName: 'Riya Patel',
        snippet: 'Review **release** `plan`'
      })
      threadId = thread.id
    })

    const view = render(
      <TooltipProvider>
        <UnifiedGroupChatTabStrip />
      </TooltipProvider>
    )

    const groupTab = view.baseElement.querySelector<HTMLElement>(`[id="${chatTabId(GROUP_ID)}"]`)!
    const threadTab = view.baseElement.querySelector<HTMLElement>(
      `[id="${chatTabId(`thread:${threadId}`)}"]`
    )!
    expect(groupTab).not.toBeNull()
    expect(threadTab).not.toBeNull()
    expect(threadTab.getAttribute('aria-selected')).toBe('true')
    expect(threadTab.textContent).toContain('Review release plan')

    // Click primary Group tab -> returns to main Group without flashing rim.
    flashSpy.mockClear()
    fireEvent.mouseDown(groupTab, { button: 0 })
    fireEvent.click(groupTab, { detail: 1 })
    expect(useAppStore.getState().activeConversationThreadByKey[originKey]).toBeNull()
    expect(useAppStore.getState().activeAssociatedTabByConversation[originKey]).toBeNull()
    expect(groupTab.getAttribute('aria-selected')).toBe('true')
    expect(flashSpy).not.toHaveBeenCalled()

    // Repeat click on already-active Group tab -> flashes pane rim.
    fireEvent.mouseDown(groupTab, { button: 0 })
    fireEvent.click(groupTab, { detail: 1 })
    expect(flashSpy).toHaveBeenCalledWith(originKey)

    flashSpy.mockRestore()
  })

  it('renames a thread tab inline on right-click Rename thread and double-click with zero modal dialog, and deletes via context menu', async () => {
    const origin = {
      kind: 'group' as const,
      accountId: ME_ID,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const originKey = conversationOriginKey(origin)

    let threadId = ''
    act(() => {
      useAppStore.getState().openGroupChat({ accountId: ME_ID, conversationId: GROUP_ID })
      const thread = useAppStore.getState().createConversationThread(origin, {
        title: 'New thread',
        activate: true
      })
      threadId = thread.id
    })

    const view = render(
      <TooltipProvider>
        <UnifiedGroupChatTabStrip />
      </TooltipProvider>
    )

    const threadTabSelector = `[id="${chatTabId(`thread:${threadId}`)}"]`
    const threadTab = view.baseElement.querySelector<HTMLElement>(threadTabSelector)!
    expect(threadTab).not.toBeNull()

    // Right-click thread tab -> Rename thread opens an inline input directly inside the tab (no modal dialog).
    fireEvent.contextMenu(threadTab)
    const renameItem = await screen.findByText('Rename thread')
    expect(screen.getByText('Delete thread')).toBeTruthy()
    fireEvent.click(renameItem)

    expect(document.querySelector('[data-rename-thread-dialog]')).toBeNull()
    const inlineInput = view.baseElement.querySelector<HTMLInputElement>(
      '[data-chat-tab-rename-input]'
    )!
    expect(inlineInput).not.toBeNull()
    expect(inlineInput.value).toBe('New thread')

    fireEvent.change(inlineInput, { target: { value: 'API design' } })
    fireEvent.keyDown(inlineInput, { key: 'Enter' })

    expect(useAppStore.getState().conversationThreadsByKey[originKey]?.[0]?.title).toBe(
      'API design'
    )
    expect(view.baseElement.querySelector('[data-chat-tab-rename-input]')).toBeNull()

    // Double-clicking the thread tab also edits inline directly on the tab title; Escape cancels.
    const renamedTab = view.baseElement.querySelector<HTMLElement>(threadTabSelector)!
    fireEvent.doubleClick(renamedTab)
    const dblInput = view.baseElement.querySelector<HTMLInputElement>(
      '[data-chat-tab-rename-input]'
    )!
    expect(dblInput).not.toBeNull()
    expect(document.querySelector('[data-rename-thread-dialog]')).toBeNull()
    fireEvent.change(dblInput, { target: { value: 'Abandoned title' } })
    fireEvent.keyDown(dblInput, { key: 'Escape' })
    expect(useAppStore.getState().conversationThreadsByKey[originKey]?.[0]?.title).toBe(
      'API design'
    )

    // Right-click thread tab -> Delete thread -> confirm deletes thread.
    fireEvent.contextMenu(view.baseElement.querySelector<HTMLElement>(threadTabSelector)!)
    fireEvent.click(await screen.findByText('Delete thread'))
    const confirmDelete = await screen.findByRole('button', { name: 'Delete thread' })
    fireEvent.click(confirmDelete)
    expect(useAppStore.getState().conversationThreadsByKey[originKey]).toBeUndefined()
  })
})
