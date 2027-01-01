import { useLayoutEffect } from 'react'
import { useDocumentAppearance } from '@/app-shell/appearance/use-document-appearance'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { FixturePeople, readySnapshot } from '@/component-fixtures/fixture-people'
import { useAppStore } from '@/store'
import { ChatWorkspaceFixture } from '../native-chat/ChatWorkspaceFixture'
import { createBenchChatApi } from './conversation-transcript-memory-bench-api'
import { BENCH_ME_ID, buildBenchDataset } from './conversation-transcript-memory-bench-data'
import { resetChatClientStoreForTest } from './chat-client-store'

const datasets = [...buildBenchDataset(38, 2)]
datasets[1]!.directMessages.splice(15)
datasets[1]!.groupMessages.splice(12)
const snapshot = {
  ...readySnapshot(datasets.map(({ contact }) => contact)),
  accountId: BENCH_ME_ID
}

function conversations(mode: 'direct' | 'group') {
  function select(index: number) {
    const state = useAppStore.getState()
    const conversation = datasets[index]!
    if (mode === 'direct') {
      state.openContactChat({ accountId: BENCH_ME_ID, personId: conversation.contact.id })
    } else {
      state.openGroupChat({
        accountId: BENCH_ME_ID,
        conversationId: conversation.groupConversation.id
      })
    }
  }

  function Workspace() {
    useLayoutEffect(() => {
      select(1)
      select(0)
    }, [])
    return (
      <FixturePeople snapshot={snapshot}>
        <ChatWorkspaceFixture />
      </FixturePeople>
    )
  }

  return defineFixture({
    width: 1240,
    setup: () => {
      const { api, pushLiveMessage, replaceLiveMessage } = createBenchChatApi(
        structuredClone(datasets)
      )
      Reflect.set(window.api.people, 'nearby', undefined)
      resetChatClientStoreForTest()
      Reflect.set(window.api, 'chat', {
        ...api,
        send: async (request: Parameters<typeof api.send>[0]) => {
          const queued = pushLiveMessage(mode, 0, {
            clientId: request.clientId,
            body: request.text,
            senderId: BENCH_ME_ID,
            state: 'sending',
            serverId: null,
            serverSeq: null
          })
          await new Promise<void>((resolve) => {
            window.addEventListener('fixture-acknowledge-send', () => resolve(), { once: true })
          })
          const reply = await api.send(request)
          if (reply.ok) {
            replaceLiveMessage({ ...queued, ...reply.value })
          }
          return reply
        }
      })
      Reflect.set(window, 'fixtureConversationScroll', {
        append: (text: string) => pushLiveMessage(mode, 0, text),
        select
      })
    },
    store: { workspaceSessionReady: true, persistedUIReady: true, sidebarOpen: true },
    render: () => <Workspace />
  })
}

export const direct = conversations('direct')
export const group = conversations('group')

function DocumentAppearance(): null {
  useDocumentAppearance()
  return null
}

/** `direct`, painted from its appearance settings the way the app paints itself. */
export const painted = defineFixture({
  ...direct,
  render: () => (
    <>
      <DocumentAppearance />
      {direct.render()}
    </>
  )
})
