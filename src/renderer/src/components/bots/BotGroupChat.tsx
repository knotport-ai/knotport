import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { botGroupReplyDraft } from '../../../../shared/bots/bot-group-mentions'
import { BotGroupTranscriptOwner, useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { BotGroupTranscriptLoadState } from './BotGroupTranscriptLoadState'
import { cn } from '@/lib/class-names'
import { toast } from 'sonner'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import { useBotGroupTranscript } from './use-bot-group-transcript'
import { useBotGroupRoomRead } from './use-bot-group-room-read'
import {
  botGroupRoom,
  findBotGroupRoom,
  type BotGroupMessage
} from '../../../../shared/bots/bot-group'
import { NativeChatComposer } from '../native-chat/composer/NativeChatComposer'
import { NativeChatPaneFileDropSurface } from '../native-chat/attachments/intake/NativeChatPaneFileDropSurface'
import { useBotGroupComposerRoom } from './use-bot-group-composer-room'
import { useBotGroupComposerTransport } from './use-bot-group-composer-transport'
import { useBotTranscriptFollow } from './use-bot-transcript-follow'
import { useBotGroupHeldTurns } from './use-bot-group-held-turns'
import { NativeChatMentionNamesContext } from '../native-chat/native-chat-markdown-mentions'
import { botGroupRoomTimeline } from '../../../../shared/bots/bot-group-room-order'
import { NativeChatTranscriptColumn } from '../native-chat/NativeChatTranscriptColumn'
import {
  BOT_GROUP_TIMELINE_GUTTER_CLASS,
  BOT_GROUP_TRANSCRIPT_COLUMN_CLASS
} from '../native-chat/appearance/native-chat-appearance-style'
import { NativeChatTranscriptViewport } from '../native-chat/NativeChatTranscriptViewport'
import { NativeChatDock, NativeChatDockTranscript } from '../native-chat/pane/dock/NativeChatDock'
import { useNativeChatSurface } from '../native-chat/use-native-chat-surface'
import { NativeChatSurface, NativeChatSurfaceFindBar } from '../native-chat/NativeChatSurface'
import { useBotGroupLinkContextFor, type BotGroupRoomLinks } from './use-bot-group-room-links'
import { BotGroupSessionReader, type BotGroupSession } from './BotGroupSessionReader'
import { BotGroupVirtualizedTimeline } from './BotGroupVirtualizedTimeline'
import {
  botGroupSurfaceMenu,
  BotGroupTranscriptRows,
  buildBotGroupOwnerRows,
  buildBotGroupReaders,
  useBotGroupTranscriptRows
} from './bot-group-transcript-rows'
import { BotGroupApprovalDock } from './BotGroupApprovalDock'
import { BotGroupDelegationList } from './BotGroupDelegationList'
import { BotGroupRoomTitleRow } from './BotGroupRoomTitleRow'
import type { ConversationTranscriptWindow } from '@/lib/list-interaction/chat-transcript-window'
import { RowTimelineDrum } from '../conversations/timeline/RowTimelineDrum'
import { useTimelineFit } from '../native-chat/viewport/timeline/use-timeline-fit'
import type { TimelineItem } from '../native-chat/viewport/timeline/timeline-item'
import { useBotGroupTimeline } from './use-bot-group-timeline'
import {
  readNativeChatDraftCache,
  writeNativeChatDraftCache
} from '../native-chat/drafts/native-chat-draft-views'
import type { NativeChatComposerHandle } from '../native-chat/composer/native-chat-composer-types'

const EMPTY_MESSAGES: BotGroupMessage[] = []
const timelineSlotIndex = (item: TimelineItem): number => item.slotIndex ?? -1

export function BotGroupChat({
  roomId,
  tabId,
  isVisible,
  isFocusedGroup
}: {
  /** The room tab's entity: the group's id, or one of its threads'. */
  roomId: string
  tabId: string
  isVisible: boolean
  isFocusedGroup: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const groups = useBotGroups()
  const place = findBotGroupRoom(groups, roomId)
  const placeGroup = place?.group
  const threadId = place?.threadId
  // Thread rooms derive a `{ ...group, members }` view; memoize so `readers` stays stable while transcript data is loading.
  const found = useMemo(
    () => (placeGroup ? botGroupRoom(placeGroup, threadId) : undefined),
    [placeGroup, threadId]
  )
  const roomName = placeGroup ? botGroupRoomLabel(placeGroup, threadId) : undefined
  useEffect(() => {
    if (roomName) {
      useAppStore.getState().setTabLabel(tabId, roomName)
    }
  }, [tabId, roomName])
  const bots = useBots()

  const [error, setError] = useState<string | null>(null)
  const [sessions, setSessions] = useState<ReadonlyMap<string, BotGroupSession>>(() => new Map())
  const report = useCallback(
    (sessionId: string, session: BotGroupSession | null) =>
      setSessions((current) => {
        if (session ? current.get(sessionId) === session : !current.has(sessionId)) {
          return current
        }
        const next = new Map(current)
        if (session) {
          next.set(sessionId, session)
        } else {
          next.delete(sessionId)
        }
        return next
      }),
    []
  )
  const {
    data,
    apply,
    loadEarlier,
    loading: transcriptLoading,
    retry: retryTranscript
  } = useBotGroupTranscript(place?.group, threadId, isVisible, setError)
  const group = data?.group ?? found
  const fileContexts = useBotGroupFileContexts(bots, group, tabId)
  const roomContext = (group && fileContexts.get(group.id)) ?? null
  useBotGroupRoomRead(group?.folderWorkspaceId, isVisible)
  const loaded = data?.messages ?? EMPTY_MESSAGES
  const { room, mentionNames, recipientId } = useBotGroupComposerRoom(
    `bot-group:${roomId}`,
    group,
    bots
  )
  const chosenId = group?.members.find((member) => member.botId === recipientId)?.sessionId
  const chosen = chosenId ? sessions.get(chosenId) : undefined
  const followAfterSend = useRef<() => void>(() => {})
  const transport = useBotGroupComposerTransport({
    roomId,
    threadId,
    group,
    chosen,
    onSent: (message) => apply({ kind: 'sent', message }),
    onSubmitted: () => followAfterSend.current(),
    onError: setError
  })
  const optimistic = transport.optimistic
  const messages = useMemo(
    () =>
      botGroupRoomTimeline(
        optimistic && !loaded.some(({ id }) => id === optimistic.id)
          ? [...loaded, optimistic]
          : loaded,
        data?.replies
      ),
    [loaded, data?.replies, optimistic]
  )
  const readers = useMemo(
    () => buildBotGroupReaders(group, bots, messages),
    [group, bots, messages]
  )
  const composerRef = useRef<NativeChatComposerHandle>(null)
  const working =
    group?.members.some((member) => sessions.get(member.sessionId)?.isWorking) ?? false
  const [rows] = useState(() => new BotGroupTranscriptRows())
  const previews = transport.optimisticPreviews
  const ownerRows = useMemo(
    () =>
      buildBotGroupOwnerRows(
        messages,
        optimistic && previews ? { id: optimistic.id, previews } : undefined
      ),
    [messages, optimistic, previews]
  )
  const ownerRowList = useMemo(() => [...ownerRows.values()], [ownerRows])
  useBotGroupTranscriptRows(rows, 'room', ownerRowList)
  const follow = useBotTranscriptFollow({
    transcriptKey: roomId,
    messageCopyText: rows.messageCopyText,
    itemCount: messages.reduce(
      (count, message) =>
        count +
        1 +
        message.turns.length +
        (message.remoteAsks?.filter((ask) => ask.reply).length ?? 0),
      0
    ),
    isWorking: working,
    isVisible
  })
  const heldTurns = useBotGroupHeldTurns({
    roomId,
    messages,
    sessions,
    rows,
    isFollowingEnd: follow.isFollowingEnd
  })
  const timeline = useBotGroupTimeline(placeGroup, bots, messages)
  const timelineFits = useTimelineFit(follow.scrollRef)
  const rowStartsRef = useRef<ConversationTranscriptWindow['readRowStarts']>(null)
  const readRowStarts = useCallback(() => rowStartsRef.current?.() ?? null, [])
  const roomLinkContext = roomContext?.fileLinkContext ?? null
  const linkContextFor = useBotGroupLinkContextFor(fileContexts, roomLinkContext)
  const surface = useNativeChatSurface({
    tabId,
    sessionId: `bot-group:${roomId}`,
    isVisible,
    isFocusedGroup,
    composerRef,
    transcriptRef: follow.transcriptRef,
    fileLinkContext: roomLinkContext,
    composerReady: Boolean(group),
    conversationShown: messages.length > 0,
    menu: botGroupSurfaceMenu(linkContextFor, roomName, group, roomLinkContext?.worktreePath),
    sessionHistory: 'workspace'
  })
  const { onLinkClick } = surface
  const roomLinks = useMemo<BotGroupRoomLinks>(
    () => ({ onLinkClick, request: surface.requestLinkActions, rootRef: surface.rootRef }),
    [onLinkClick, surface.requestLinkActions, surface.rootRef]
  )
  const stop = useCallback(
    (botId?: string) => {
      if (!group) {
        return
      }
      void callBotRpc<{ results: { ok: boolean; refusal?: { message: string } }[] }>(
        group,
        'bots.groups.stop',
        { groupId: group.id, botId, threadId }
      )
        .then(({ results }) => {
          for (const result of results) {
            if (!result.ok) {
              toast.error(
                result.refusal?.message ??
                  translate('bots.groups.stopCouldNotBeConfirmed', 'Stop could not be confirmed.')
              )
            }
          }
        })
        .catch(() =>
          toast.error(
            translate('bots.groups.stopCouldNotBeConfirmed', 'Stop could not be confirmed.')
          )
        )
    },
    [group, threadId]
  )
  const reply = useCallback(
    (botId: string) => {
      if (!group) {
        return
      }
      const scope = `bot-group:${roomId}`
      writeNativeChatDraftCache(
        scope,
        botGroupReplyDraft(botId, readNativeChatDraftCache(scope), group, bots)
      )
      composerRef.current?.focus()
    },
    [roomId, group, bots]
  )

  const { jumpToLatest } = follow
  useLayoutEffect(() => {
    followAfterSend.current = () => jumpToLatest('send')
  }, [jumpToLatest])
  return (
    <NativeChatPaneFileDropSurface className="relative flex h-full min-h-0 min-w-0 w-full">
      <NativeChatSurface surface={surface} working={working} data-bot-group={group?.id}>
        {group && placeGroup && isVisible ? (
          <BotGroupRoomTitleRow
            room={group}
            group={placeGroup}
            onChange={(saved) => apply({ kind: 'group', group: botGroupRoom(saved, threadId) })}
          />
        ) : null}
        {group
          ? readers.map((turn) => (
              <BotGroupSessionReader
                key={turn.sessionId}
                target={botTarget(group)}
                turn={turn}
                visible={isVisible}
                report={report}
              />
            ))
          : null}
        <NativeChatDockTranscript>
          <NativeChatMentionNamesContext.Provider value={mentionNames}>
            <NativeChatTranscriptViewport
              scrollRef={follow.scrollRef}
              scrollerProps={follow.scrollerProps}
              toolRunScroll={follow.toolRunScroll}
              forwardedGesture={follow.forwardedGesture}
              showJump={follow.showJump}
              onJump={follow.jumpToLatest}
              overlays={
                <>
                  {timelineFits ? (
                    <RowTimelineDrum
                      key={roomId}
                      items={timeline.items}
                      avatars={timeline.avatars}
                      scrollRef={follow.scrollRef}
                      readRowStarts={readRowStarts}
                      slotIndexOf={timelineSlotIndex}
                      beforeScroll={follow.railWheel}
                    />
                  ) : null}
                  <NativeChatSurfaceFindBar surface={surface} isVisible={isVisible} />
                </>
              }
            >
              <BotGroupTranscriptOwner
                context={roomContext}
                sessionId={null}
                tabId={tabId}
                isVisible={isVisible}
              >
                <NativeChatTranscriptColumn
                  ref={follow.contentRef}
                  className={cn(
                    BOT_GROUP_TRANSCRIPT_COLUMN_CLASS,
                    timelineFits && BOT_GROUP_TIMELINE_GUTTER_CLASS
                  )}
                  onRunToggled={heldTurns.onRunToggled}
                >
                  {data?.hasEarlier ? (
                    <Button variant="ghost" size="sm" onClick={loadEarlier}>
                      {t('bots.groups.loadEarlierMessages', 'Load earlier messages')}
                    </Button>
                  ) : null}
                  {!data ? (
                    <BotGroupTranscriptLoadState
                      error={error}
                      loading={transcriptLoading}
                      onRetry={retryTranscript}
                    />
                  ) : messages.length === 0 ? (
                    <div className="py-12 text-center">
                      <h2 className="text-sm font-medium text-chat-foreground">{group?.name}</h2>
                      <p className="mt-2 text-sm text-chat-foreground-faint">
                        {t(
                          'bots.groups.startAConversationWithThisGroupMentionBots',
                          'Start a conversation with this group. Mention bots with @Name or @everyone.'
                        )}
                      </p>
                    </div>
                  ) : (
                    <BotGroupVirtualizedTimeline
                      rowStartsRef={rowStartsRef}
                      roomKey={roomId}
                      scrollRef={follow.scrollRef}
                      isVisible={isVisible}
                      hostId={data.group.hostId}
                      tabId={tabId}
                      messages={messages}
                      ownerRows={ownerRows}
                      roomContext={roomContext}
                      fileContexts={fileContexts}
                      roomLinks={roomLinks}
                      roomRows={rows}
                      sessions={sessions}
                      onStop={stop}
                      onReply={reply}
                      scrollMessageToTop={follow.scrollMessageToTop}
                      expandedTurnIds={heldTurns.expandedTurnIds}
                      onToggleTurn={heldTurns.toggleTurn}
                      readerAtEnd={follow.readerAtEnd}
                    />
                  )}
                  <BotGroupDelegationList placeGroup={placeGroup} bots={bots} />
                </NativeChatTranscriptColumn>
              </BotGroupTranscriptOwner>
            </NativeChatTranscriptViewport>
          </NativeChatMentionNamesContext.Provider>
        </NativeChatDockTranscript>
        <NativeChatDock active={isVisible}>
          {group ? <BotGroupApprovalDock group={group} sessions={sessions} /> : null}
          <NativeChatComposer
            ref={composerRef}
            showStarterPrompts={isVisible && Boolean(data) && messages.length === 0}
            terminalTabId={tabId}
            paneKey={`bot-group:${roomId}`}
            draftScopeKey={`bot-group:${roomId}`}
            targetPtyId={null}
            agent={readers.find((reader) => reader.sessionId === chosenId)?.agent ?? 'claude'}
            structuredTransport={transport}
            room={room}
            isWorking={working}
            canSend={Boolean(group)}
            onStop={() => stop()}
            notices={
              data && error
                ? [
                    {
                      key: 'bot-group-error',
                      kind: 'error',
                      text: describeLoadFailure(
                        error,
                        t('emptyState.bots.groupChatNoun', 'messages'),
                        t
                      ).description
                    }
                  ]
                : []
            }
          />
        </NativeChatDock>
      </NativeChatSurface>
    </NativeChatPaneFileDropSurface>
  )
}
