// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import { ConversationIdSchema } from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { openGroupDocumentTab } from './open-group-document-tab'

vi.mock('../../../../../shared/workspace-layout/layout-owner-switch', () => ({
  KNOTPORT_LAYOUT_OWNER_IS_MAIN: false
}))

const accountId = AccountIdSchema.parse('acct_demo')
const conversationId = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const origin = { kind: 'group' as const, accountId, originId: conversationId, conversationId }
const key = conversationOriginKey(origin)
const spec = { documentId: '0193a600-1122-7000-8abc-001122334402', title: 'Launch spec' }
const state = useAppStore.getState

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    activeView: 'group-chat',
    activeGroupChat: { accountId, conversationId },
    conversationAssociatedTabsByKey: {},
    activeAssociatedTabByConversation: {}
  })
})

describe('openGroupDocumentTab', () => {
  it('opens a doc once and returns to the same tab afterwards', () => {
    openGroupDocumentTab(origin, spec)
    const [tab] = state().conversationAssociatedTabsByKey[key] ?? []
    expect(tab).toMatchObject({
      kind: 'document',
      source: 'file',
      tabId: spec.documentId,
      title: 'Launch spec',
      conversationId
    })
    expect(state().activeAssociatedTabByConversation[key]).toBe(tab?.id)

    state().selectConversationAssociatedTab(origin, null)
    expect(state().activeAssociatedTabByConversation[key]).toBeNull()
    openGroupDocumentTab(origin, spec)
    expect(state().conversationAssociatedTabsByKey[key]).toHaveLength(1)
    expect(state().activeAssociatedTabByConversation[key]).toBe(tab?.id)
  })

  it('does nothing when the person has already moved to another chat', () => {
    useAppStore.setState({ activeView: 'contact-chat', activeGroupChat: null })
    openGroupDocumentTab(origin, spec)
    expect(state().conversationAssociatedTabsByKey[key]).toBeUndefined()
  })

  it('closes a doc without touching open files', () => {
    const closeFile = vi.spyOn(state(), 'closeFile')
    openGroupDocumentTab(origin, spec)
    const tab = state().conversationAssociatedTabsByKey[key]?.[0]
    state().closeConversationAssociatedTab(key, tab?.id ?? '')
    expect(state().conversationAssociatedTabsByKey[key]).toBeUndefined()
    expect(closeFile).not.toHaveBeenCalled()
  })
})
