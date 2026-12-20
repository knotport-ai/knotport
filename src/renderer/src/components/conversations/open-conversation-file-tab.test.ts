// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import {
  conversationOriginKey,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { ConversationIdSchema } from '../../../../shared/conversations/chat-view'
import { openConversationFileTab } from './open-conversation-file-tab'

vi.mock('../../../../shared/workspace-layout/layout-owner-switch', () => ({
  KNOTPORT_LAYOUT_OWNER_IS_MAIN: false
}))

const accountId = AccountIdSchema.parse('acct_demo')
const personId = AccountIdSchema.parse('acct_peer')
const conversationId = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const root = '/workspace/conversation'
const file = {
  path: `${root}/files/brief.pdf`,
  relativePath: 'files/brief.pdf',
  name: 'brief.pdf',
  depth: 1,
  isDirectory: false
}
const state = useAppStore.getState

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it.each(['people', 'group'] as const)(
  'opens scoped %s files in a reusable conversation tab',
  (kind) => {
    const origin: ConversationOrigin =
      kind === 'people'
        ? { kind, accountId, originId: personId }
        : { kind, accountId, originId: conversationId, conversationId }
    if (kind === 'people') {
      useAppStore.setState({
        activeView: 'contact-chat',
        activeContactChat: { accountId, personId }
      })
    } else {
      useAppStore.setState({
        activeView: 'group-chat',
        activeGroupChat: { accountId, conversationId }
      })
    }
    const key = conversationOriginKey(origin)
    useAppStore.setState({ activeConversationThreadByKey: { [key]: 'review-thread' } })
    openConversationFileTab(origin, root, file)
    const [first] = state().conversationAssociatedTabsByKey[key]
    expect(first).toMatchObject({ title: 'brief.pdf', kind: 'editor', source: 'file' })
    expect(state().activeAssociatedTabByConversation[key]).toBe(first.id)
    expect(state().openFiles).toMatchObject([{ filePath: file.path, readOnly: true }])

    openConversationFileTab(origin, root, file)
    openConversationFileTab(origin, root, { ...file, path: '/workspace/other/brief.pdf' })
    expect(state().conversationAssociatedTabsByKey[key]).toEqual([first])
    expect(state().openFiles).toHaveLength(1)

    state().closeConversationAssociatedTab(key, first.id)
    expect(state().activeAssociatedTabByConversation[key]).toBeNull()
    expect(state().activeConversationThreadByKey[key]).toBe('review-thread')
    expect(state().openFiles).toEqual([])
  }
)
