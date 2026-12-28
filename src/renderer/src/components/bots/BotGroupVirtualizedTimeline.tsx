// Virtualized timeline for long BotGroupChat rooms (>= CONVERSATION_VIRTUALIZE_MIN_ROWS).
import { useCallback, useImperativeHandle, type Ref } from 'react'
import {
  CONVERSATION_VIRTUALIZE_MIN_ROWS,
  useConversationTranscriptWindow,
  type ConversationTranscriptWindow
} from '@/lib/list-interaction/chat-transcript-window'
import type { BotGroupRoomRow } from '../../../../shared/bots/bot-group-room-order'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { MessageRow } from '../native-chat/messages/rows/NativeChatMessageRow'
import type { BotGroupTranscriptRows } from './bot-group-transcript-rows'
import type { useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import { BotGroupPeerRequestLine } from './BotGroupPeerRequestLine'
import { BotGroupRemoteAsk } from './BotGroupRemoteAsk'
import type { BotGroupSession } from './BotGroupSessionReader'
import { BotGroupTurn } from './BotGroupTurn'
import type { BotGroupRoomLinks } from './use-bot-group-room-links'

type GroupFileContext =
  ReturnType<typeof useBotGroupFileContexts> extends Map<string, infer V> ? V : never

function estimateBotGroupMessageHeight(message: BotGroupRoomRow): number {
  const bodyLines = Math.max(1, Math.ceil((message.text?.length ?? 0) / 76))
  const turnsPx = message.turns.length * 140
  const asksPx = (message.remoteAsks?.length ?? 0) * 90
  return Math.min(1600, Math.max(48, bodyLines * 22 + 32 + turnsPx + asksPx))
}

export function BotGroupVirtualizedTimeline({
  rowStartsRef,
  roomKey,
  scrollRef,
  isVisible,
  hostId,
  tabId,
  messages,
  ownerRows,
  roomContext,
  fileContexts,
  roomLinks,
  roomRows,
  sessions,
  onStop,
  onReply,
  scrollMessageToTop,
  expandedTurnIds,
  onToggleTurn,
  readerAtEnd
}: {
  /** Where rows start now, for the room's timeline drum. */
  rowStartsRef?: Ref<ConversationTranscriptWindow['readRowStarts']>
  roomKey: string
  scrollRef: React.RefObject<HTMLDivElement | null>
  isVisible: boolean
  hostId: ExecutionHostId
  tabId: string
  messages: readonly BotGroupRoomRow[]
  ownerRows: ReadonlyMap<string, NativeChatMessage>
  roomContext: GroupFileContext | null
  fileContexts: ReadonlyMap<string, GroupFileContext>
  roomLinks: BotGroupRoomLinks
  roomRows: BotGroupTranscriptRows
  sessions: ReadonlyMap<string, BotGroupSession>
  onStop: (botId?: string) => void
  onReply: (botId: string) => void
  scrollMessageToTop: (element: HTMLElement) => void
  /** The turns whose steps the room keeps open, by operation. */
  expandedTurnIds: ReadonlySet<string>
  onToggleTurn: (operationId: string) => void
  readerAtEnd: () => boolean
}): React.JSX.Element {
  const getItemKey = useCallback(
    (index: number) => messages[index]?.id ?? String(index),
    [messages]
  )
  const estimateSize = useCallback(
    (index: number) => {
      const msg = messages[index]
      return msg ? estimateBotGroupMessageHeight(msg) : 80
    },
    [messages]
  )

  const transcriptWindow = useConversationTranscriptWindow({
    scrollRef,
    conversationKey: `bot-group:${roomKey}`,
    count: messages.length,
    getItemKey,
    estimateSize,
    isVisible,
    minRows: CONVERSATION_VIRTUALIZE_MIN_ROWS
  })
  const { readRowStarts } = transcriptWindow
  useImperativeHandle(rowStartsRef, () => readRowStarts, [readRowStarts])

  const renderMessage = (message: BotGroupRoomRow): React.JSX.Element => (
    <div key={message.id} data-timeline-anchor={message.id} className="space-y-5 empty:hidden">
      {message.detached ? null : ownerRows.has(message.id) ? (
        <MessageRow
          message={ownerRows.get(message.id)!}
          expandSignal={false}
          structuredAttachments
          runtimeContext={roomContext?.runtimeContext ?? null}
          onScrollMessageToTop={scrollMessageToTop}
        />
      ) : message.fromItems && message.turns.length === 1 ? null : (
        <BotGroupPeerRequestLine message={message} />
      )}
      {message.turns.map((turn) => (
        <BotGroupTurn
          key={turn.operationId}
          hostId={hostId}
          turn={turn}
          line={message.fromItems && message.turns.length === 1 ? message : undefined}
          detached={message.detached}
          tabId={tabId}
          isVisible={isVisible}
          files={fileContexts.get(turn.botId) ?? null}
          roomLinks={roomLinks}
          roomRows={roomRows}
          session={sessions.get(turn.sessionId)}
          onStop={onStop}
          onReply={onReply}
          scrollMessageToTop={scrollMessageToTop}
          expanded={expandedTurnIds.has(turn.operationId)}
          onToggleExpanded={onToggleTurn}
          readerAtEnd={readerAtEnd}
        />
      ))}
      {message.remoteAsks?.map((ask) => (
        <BotGroupRemoteAsk key={ask.requestId} ask={ask} />
      ))}
    </div>
  )

  if (!transcriptWindow.virtualized) {
    return <>{messages.map(renderMessage)}</>
  }

  return (
    <div
      role="log"
      aria-live="off"
      data-virtualized-transcript="true"
      style={{ height: `${transcriptWindow.totalSize}px`, position: 'relative', width: '100%' }}
    >
      {transcriptWindow.virtualItems.map((virtualItem) => {
        const message = messages[virtualItem.index]
        if (!message) {
          return null
        }
        return (
          <div
            key={message.id}
            ref={transcriptWindow.measureElement}
            data-index={virtualItem.index}
            aria-setsize={messages.length}
            aria-posinset={virtualItem.index + 1}
            className="flow-root pb-5"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              contain: 'layout style',
              transform: `translateY(${virtualItem.start}px)`
            }}
          >
            {renderMessage(message)}
          </div>
        )
      })}
    </div>
  )
}
