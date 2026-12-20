// Interactive fixture for the Track B long-chat DOM & memory benchmark (1:1 ContactChat & UnifiedGroupChat).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { FIXTURE_NOW } from '../../component-fixtures/fixture-people'
import {
  pinConversationMessage,
  resetConversationMessageStateForTest
} from '../conversations/message-actions/conversation-message-state-store'
import { UnifiedGroupChatView } from '../bots/UnifiedGroupChat'
import { useUnifiedGroupChat } from '../bots/use-unified-group-chat'
import { ContactChat } from './ContactChat'
import { resetChatClientStoreForTest } from './chat-client-store'
import { createBenchChatApi } from './conversation-transcript-memory-bench-api'
import {
  BENCH_ME_ID,
  buildBenchDataset,
  countModelQueryMatches,
  type BenchChatDataset
} from './conversation-transcript-memory-bench-data'

type BenchMode = 'direct' | 'group'

type BenchControl = {
  getState: () => {
    mode: BenchMode
    chatIndex: number
    messageCount: number
    chatCount: number
    loadedCount: number
    hasMore: boolean
    modelLoremCount: number
    oldestMessageId: string | null
    newestMessageId: string | null
  }
  switchChat: (index: number) => void
  loadEarlierPage: () => boolean
  pushLiveMessage: (text?: string) => string
}

type BenchRuntime = {
  datasets: BenchChatDataset[]
  pushLiveMessage: (mode: BenchMode, chatIndex: number, text?: string) => { clientId: string }
  messageCount: number
  chatCount: number
}

const NOOP = (): void => {}
const EMPTY_BOTS = [] as const

let activeRuntime: BenchRuntime | null = null

function readBenchParams(): { messageCount: number; chatCount: number } {
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
  const rawN = Number(params?.get('n'))
  const rawChats = Number(params?.get('chats'))
  const messageCount = Number.isFinite(rawN) && rawN >= 20 && rawN <= 5000 ? Math.floor(rawN) : 2000
  const chatCount =
    Number.isFinite(rawChats) && rawChats >= 1 && rawChats <= 20 ? Math.floor(rawChats) : 10
  return { messageCount, chatCount }
}

function setupBenchRuntime(): BenchRuntime {
  const { messageCount, chatCount } = readBenchParams()
  const datasets = buildBenchDataset(messageCount, chatCount)
  const { api, pushLiveMessage } = createBenchChatApi(datasets)
  resetChatClientStoreForTest()
  resetConversationMessageStateForTest()
  const prevApi = Reflect.get(window, 'api')
  const mergedApi =
    typeof prevApi === 'object' && prevApi !== null ? { ...prevApi, chat: api } : { chat: api }
  Reflect.set(window, 'api', mergedApi)
  for (const item of datasets) {
    const oldestDirect = item.directMessages[0]
    if (oldestDirect) {
      pinConversationMessage(`direct:${item.directConversation.id}`, oldestDirect.clientId)
    }
    const oldestGroup = item.groupMessages[0]
    if (oldestGroup) {
      pinConversationMessage(`group:${item.groupConversation.id}`, oldestGroup.clientId)
    }
  }
  activeRuntime = { datasets, pushLiveMessage, messageCount, chatCount }
  return activeRuntime
}

function ensureRuntime(): BenchRuntime {
  return activeRuntime ?? setupBenchRuntime()
}

function BenchGroupRoom({
  dataset,
  onReportGroupState
}: {
  dataset: BenchChatDataset
  onReportGroupState: (state: {
    loadedCount: number
    hasMore: boolean
    loadEarlier: () => void
  }) => void
}): React.JSX.Element {
  const chat = useUnifiedGroupChat(BENCH_ME_ID, dataset.groupConversation.id)
  useEffect(() => {
    onReportGroupState({
      loadedCount: chat.messages.length,
      hasMore: chat.hasMore,
      loadEarlier: chat.loadEarlier
    })
  }, [chat.hasMore, chat.loadEarlier, chat.messages.length, onReportGroupState])

  return (
    <UnifiedGroupChatView
      group={chat.group ?? dataset.groupConversation}
      accountId={BENCH_ME_ID}
      messages={chat.messages}
      localBots={EMPTY_BOTS}
      hasMore={chat.hasMore}
      loadingEarlier={chat.loadingEarlier}
      onLoadEarlier={chat.loadEarlier}
      hasOlderLoaded={chat.hasOlderLoaded}
      onTrimOlderHistory={chat.trimOlderHistory}
      onSend={NOOP}
      onRetry={chat.retry}
      onDiscard={chat.discard}
      onManageMembers={NOOP}
      nowMs={FIXTURE_NOW}
    />
  )
}

function ConversationMemoryBenchShell({ mode }: { mode: BenchMode }): React.JSX.Element {
  const runtime = useMemo(() => ensureRuntime(), [])
  const [chatIndex, setChatIndex] = useState(0)
  const groupStateRef = useRef<{
    loadedCount: number
    hasMore: boolean
    loadEarlier: () => void
  }>({
    loadedCount: 0,
    hasMore: false,
    loadEarlier: NOOP
  })
  const reportGroupState = useCallback(
    (next: { loadedCount: number; hasMore: boolean; loadEarlier: () => void }) => {
      groupStateRef.current = next
    },
    []
  )

  const current = runtime.datasets[chatIndex] ?? runtime.datasets[0]!

  useEffect(() => {
    const control: BenchControl = {
      getState: () => {
        const list = mode === 'direct' ? current.directMessages : current.groupMessages
        const mountedMessageRows = document.querySelectorAll('[data-contact-message]').length
        const hasMoreButton = document.querySelector('[data-contact-chat-load-earlier]') !== null
        return {
          mode,
          chatIndex,
          messageCount: runtime.messageCount,
          chatCount: runtime.chatCount,
          loadedCount: mode === 'group' ? groupStateRef.current.loadedCount : mountedMessageRows,
          hasMore: mode === 'group' ? groupStateRef.current.hasMore : hasMoreButton,
          modelLoremCount: countModelQueryMatches(list, 'lorem'),
          oldestMessageId: list[0]?.clientId ?? null,
          newestMessageId: list.at(-1)?.clientId ?? null
        }
      },
      switchChat: (index: number) => {
        const clamped =
          ((index % runtime.datasets.length) + runtime.datasets.length) % runtime.datasets.length
        setChatIndex(clamped)
      },
      loadEarlierPage: () => {
        if (mode === 'group') {
          if (!groupStateRef.current.hasMore) {
            return false
          }
          groupStateRef.current.loadEarlier()
          return true
        }
        const button = document.querySelector<HTMLButtonElement>('[data-contact-chat-load-earlier]')
        if (!button || button.disabled) {
          return false
        }
        button.click()
        return true
      },
      pushLiveMessage: (text?: string) => {
        const msg = runtime.pushLiveMessage(mode, chatIndex, text)
        return msg.clientId
      }
    }
    Reflect.set(window, '__knotportBenchControl', control)
    return () => {
      Reflect.deleteProperty(window, '__knotportBenchControl')
    }
  }, [chatIndex, current, mode, runtime])

  const chatKey = `${mode}:${BENCH_ME_ID}:${current.contact.id}`

  return (
    <div
      data-bench-shell={mode}
      data-bench-chat-index={chatIndex}
      className="flex h-[760px] w-full flex-col bg-chat-canvas text-chat-foreground"
    >
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto bg-muted/40 px-3 py-1.5">
        {runtime.datasets.map((item) => {
          const active = item.chatIndex === chatIndex
          return (
            <button
              key={item.chatIndex}
              type="button"
              data-bench-chat-tab={item.chatIndex}
              onClick={() => setChatIndex(item.chatIndex)}
              className={
                active
                  ? 'rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground'
                  : 'rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              }
            >
              {mode === 'direct' ? `DM #${item.chatIndex + 1}` : `Group #${item.chatIndex + 1}`}
            </button>
          )
        })}
      </div>
      <div className="relative min-h-0 flex-1">
        {mode === 'direct' ? (
          <ContactChat
            key={chatKey}
            chatKey={chatKey}
            accountId={BENCH_ME_ID}
            person={current.contact}
          />
        ) : (
          <BenchGroupRoom key={chatKey} dataset={current} onReportGroupState={reportGroupState} />
        )}
      </div>
    </div>
  )
}

export const directBench = defineFixture({
  width: 960,
  setup: () => {
    setupBenchRuntime()
  },
  render: () => <ConversationMemoryBenchShell mode="direct" />
})

export const groupBench = defineFixture({
  width: 960,
  setup: () => {
    setupBenchRuntime()
  },
  render: () => <ConversationMemoryBenchShell mode="group" />
})
