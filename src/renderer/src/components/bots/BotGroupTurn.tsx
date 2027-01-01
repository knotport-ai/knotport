import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { nativeChatStepDensity } from '../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { memo, useCallback, useMemo } from 'react'
import { createNativeChatMessageListProjection } from '../native-chat/conversation/projection/native-chat-message-list-projection'
import { Reply, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NativeChatWorkingStatus } from '../native-chat/conversation/turns/NativeChatWorkingStatus'
import type { NativeChatTranscriptRowContext } from '../native-chat/messages/rows/NativeChatTranscriptRow'
import { NativeChatTranscriptRowStack } from '../native-chat/viewport/virtualization/NativeChatTranscriptItems'
import { desktopStructuredTranscript } from '../native-chat/conversation/projection/structured-agent-session-message-projection'
import { buildNativeChatTranscriptSlots } from '../native-chat/conversation/slots/native-chat-transcript-slots'
import { useNativeChatSubagentScope } from '../native-chat/subagents/use-native-chat-subagent-scope'
import {
  closeNativeChatSubagentOnEscape,
  noteNativeChatSubagentParent,
  openNativeChatSubagent,
  useNativeChatOpenSubagent,
  type NativeChatSubagentView
} from '../native-chat/subagents/native-chat-open-subagent'
import { useBots } from '@/lib/bot-catalog'
import { isChiefOfStaffBot } from '../../../../shared/bots/chief-of-staff-policy'
import { useBotAvatarSrc, useBotUpload } from './bot-avatar-image'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import {
  type BotGroupMessage,
  type BotGroupTurn as Turn,
  withBotGroupTurnAnswer
} from '../../../../shared/bots/bot-group'
import type { BotGroupSession } from './BotGroupSessionReader'
import { nativeChatLoaderState } from '../../../../shared/native-chat/transcript/turns/native-chat-loader-state'
import type { NativeChatTurnStatus } from '../../../../shared/native-chat/transcript/turns/native-chat-turn-status'

import { BotGroupTranscriptOwner, type useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import {
  useNativeChatExplicitFileOpener,
  useNativeChatFileLinkClick
} from '../native-chat/links/actions/use-native-chat-file-link-click'
import { useRecheckNativeChatFileLinksWhenSettled } from '../native-chat/links/actions/use-native-chat-file-link-existence'
import { NativeChatLinkProviders } from '../native-chat/links/actions/NativeChatLinkProviders'
import { NativeChatBotAnswerContext } from '../native-chat/messages/rows/native-chat-bot-answer-context'
import type { CommentMarkdownLinkClickHandler } from '@/components/comment-markdown/comment-markdown-element-renderers'
import { routeNativeChatHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { BotGroupRoomLinks } from './use-bot-group-room-links'
import { type BotGroupTranscriptRows, useBotGroupTranscriptRows } from './bot-group-transcript-rows'
import { botCodedText } from '../../../../shared/bots/bot-failure-copy'
import { isQuietBotGroupWake } from '../../../../shared/bots/bot-group-quiet-wake'
import { BotGroupPeerRequestLine } from './BotGroupPeerRequestLine'
import { isBotGroupTurnFinished, isBotGroupTurnWorking } from './use-bot-group-held-turns'
const noItems: never[] = []
export const BotGroupTurn = memo(function BotGroupTurn({
  hostId,
  turn,
  line,
  detached,
  session,
  onStop,
  onReply,
  scrollMessageToTop,
  files,
  roomLinks,
  roomRows,
  tabId,
  isVisible,
  expanded,
  onToggleExpanded,
  readerAtEnd
}: {
  /** The group's host, which runs its members. */
  hostId: ExecutionHostId
  turn: Turn
  line?: BotGroupMessage
  detached?: true
  files: ReturnType<typeof useBotGroupFileContexts> extends Map<string, infer Context>
    ? Context | null
    : never
  roomLinks: BotGroupRoomLinks
  roomRows: BotGroupTranscriptRows
  tabId: string
  isVisible: boolean
  session?: BotGroupSession
  onStop: (botId: string) => void
  onReply: (botId: string) => void
  scrollMessageToTop: (element: HTMLElement) => void
  /** The room keeps the turn's steps open: it runs, or the reader has them so. */
  expanded: boolean
  onToggleExpanded: (operationId: string) => void
  readerAtEnd: () => boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  useUiLanguageRevision()
  const everyStep = useAppStore((state) => nativeChatStepDensity(state.settings) === 'every-step')
  const allBots = useBots()
  const liveBot = useMemo(
    () => allBots.find((entry) => entry.hostId === hostId && entry.id === turn.botId) ?? null,
    [allBots, hostId, turn.botId]
  )
  const bot = useMemo(
    () => ({
      hostId,
      id: turn.botId,
      name: turn.botName,
      avatar: turn.avatar
    }),
    [hostId, turn.botId, turn.botName, turn.avatar]
  )
  const upload = useBotUpload(bot)
  const src = useBotAvatarSrc(bot)
  const dawnPuff = Boolean(liveBot && isChiefOfStaffBot(liveBot) && upload === null)
  const submissions = session?.submissions ?? noItems
  const readTurn = session?.groupTurnItems
  const items = useMemo(
    () => turn.frozenItems ?? readTurn?.(turn.operationId, turn.workerDispatchIds) ?? noItems,
    [turn.frozenItems, turn.operationId, turn.workerDispatchIds, readTurn]
  )
  const canHide = Boolean(line || detached || turn.joinedIn)
  const quiet = useMemo(
    () => canHide && isQuietBotGroupWake(turn, items, detached),
    [canHide, turn, items, detached]
  )
  const canonical = items.find((item) => item.body.kind === 'turn')
  const lifecycle = canonical?.body.kind === 'turn' ? canonical.body : null
  const submission = submissions.find(
    (item) => item.clientMessageId === turn.operationId || item.queuedMessageId === turn.operationId
  )
  const queued = session?.queuedMessages.holds(turn.operationId)
  const finished = isBotGroupTurnFinished(turn)
  const working = isBotGroupTurnWorking(turn, items)
  const rejection =
    (turn.error === undefined ? null : botCodedText(turn.error, turn.failure, t)) ??
    (submission?.dispatchState === 'rejected' ? submission.reason : null)
  const status = useMemo<NativeChatTurnStatus>(
    () => ({
      thinking: false,
      startedAt: lifecycle?.startedAt ?? null,
      workedSeconds:
        lifecycle && lifecycle.state !== 'running'
          ? (lifecycle.durationMs ??
              (lifecycle.completedAt !== undefined && lifecycle.startedAt !== undefined
                ? lifecycle.completedAt - lifecycle.startedAt
                : 0)) / 1000
          : null,
      verdict: lifecycle?.outcome
    }),
    [lifecycle]
  )
  const projection = useMemo(() => desktopStructuredTranscript.transcript(items), [items])
  const project = useMemo(() => createNativeChatMessageListProjection(), [])
  const projected = useMemo(
    () => project(projection.messages, { items, submissions }),
    [project, projection.messages, items, submissions]
  )
  const messages = useMemo(
    () =>
      withBotGroupTurnAnswer(
        projected.conversation.filter((message) => message.role !== 'user'),
        { operationId: turn.operationId, answer: turn.answer, reply: turn.reply }
      ),
    [projected.conversation, turn.operationId, turn.answer, turn.reply]
  )
  useBotGroupTranscriptRows(roomRows, turn.operationId, quiet ? noItems : messages)
  // Each room turn opens its subagents in place, as a chat pane does, keyed to this turn.
  const subagentKey = `bot-group-turn:${turn.operationId}`
  const openId = useNativeChatOpenSubagent(subagentKey)?.agentId ?? null
  const subagentView = useMemo<NativeChatSubagentView>(
    () => ({
      agentId: openId,
      open: (agentId) => openNativeChatSubagent(subagentKey, agentId),
      noteParent: (parentId) =>
        openId === null ? undefined : noteNativeChatSubagentParent(subagentKey, openId, parentId)
    }),
    [openId, subagentKey]
  )
  const scope = useNativeChatSubagentScope({
    view: subagentView,
    conversation: messages,
    subagentRows: projected.subagentRows,
    roster: session?.subagentRoster,
    journalItems: items,
    journalSubmissions: submissions,
    latestTurn: undefined,
    isWorking: working
  })
  const subagentOpen = scope.agentId !== null
  const scopeMessages = scope.messages
  const scopeHeads = scope.heads
  // The room's turn is the one its rows stand in, so a head there names it too, not its journal's.
  const subagentHeads = useMemo(
    () =>
      scopeHeads.map((head) => ({
        ...head,
        first: { ...head.first, turnKey: subagentOpen ? undefined : turn.operationId }
      })),
    [scopeHeads, subagentOpen, turn.operationId]
  )
  const expandedKeys = useMemo(
    () => (expanded ? new Set([turn.operationId]) : new Set<string>()),
    [expanded, turn.operationId]
  )
  const slots = useMemo(
    () =>
      buildNativeChatTranscriptSlots({
        messages: scopeMessages,
        // A subagent's own rows sit in no turn of the room's.
        turnKeys: scopeMessages.map(() => (subagentOpen ? undefined : turn.operationId)),
        liveTurnKey: working && !subagentOpen ? turn.operationId : undefined,
        receipts: projection.receipts,
        turnStatuses: {
          active: working && !subagentOpen ? status : null,
          completedByTurn: working || subagentOpen ? {} : { [turn.operationId]: status }
        },
        expandedTurnKeys: expandedKeys,
        turnDiffs: new Map(),
        isWorking: scope.working,
        lifecycleWorking: scope.working,
        subagentHeads,
        botAnswers: true
      }),
    [
      scopeMessages,
      subagentOpen,
      turn.operationId,
      working,
      projection.receipts,
      status,
      expandedKeys,
      scope.working,
      subagentHeads
    ]
  )
  // The turn's own header line draws its status; its rows must not draw it again.
  const rows = useMemo(
    () => slots.map((slot) => (slot.kind === 'message' ? { ...slot, status: undefined } : slot)),
    [slots]
  )
  useRecheckNativeChatFileLinksWhenSettled(files?.existence ?? null, working)
  const openFileLink = useNativeChatFileLinkClick(
    files?.fileLinkContext ?? null,
    roomLinks.request,
    roomLinks.rootRef
  )
  const openFile = useNativeChatExplicitFileOpener(files?.fileLinkContext ?? null)
  // A member's file paths resolve in its own folder; web links open from the room's tab.
  const onLinkClick = useCallback<CommentMarkdownLinkClickHandler>(
    (event, href) =>
      (routeNativeChatHref(href).kind === 'file' ? openFileLink : roomLinks.onLinkClick)?.(
        event,
        href
      ),
    [openFileLink, roomLinks.onLinkClick]
  )
  const context: NativeChatTranscriptRowContext = {
    runtimeContext: files?.runtimeContext,
    expandSignal: everyStep,
    revealedDiff: null,
    taskListPredecessors: new Map(),
    expandedTurnIds: expandedKeys,
    onToggleExpandedTurn: onToggleExpanded,
    onOpenSubagent: scope.open,
    onScrollMessageToTop: scrollMessageToTop,
    readerAtEnd,
    onRevealDiff: () => {},
    actionablePromptIds: session?.hostWork?.actionablePromptIds
  }
  const waiting = !finished && !lifecycle && !rejection
  const membershipEnded = !finished && turn.revoked && lifecycle?.state !== 'completed'
  const pendingLabel = membershipEnded
    ? t('bots.groups.memberRemoved', 'Member removed')
    : waiting
      ? queued
        ? t('components.native-chat.queuedMessages.queued', 'Queued')
        : submission?.dispatchState === 'unknown'
          ? t('bots.groups.deliveryUnconfirmed', 'Delivery unconfirmed')
          : submission?.handoverRecorded && !submission.handedOverAt
            ? t('components.native-chat.queuedMessages.queued', 'Queued')
            : t('bots.groups.starting', 'Starting…')
      : rejection
        ? t('bots.groups.notStarted', 'Not started')
        : undefined
  if (quiet) {
    return null
  }
  return (
    <BotGroupTranscriptOwner
      context={files}
      sessionId={turn.sessionId}
      tabId={tabId}
      isVisible={isVisible}
    >
      {line ? <BotGroupPeerRequestLine message={line} /> : null}
      {/* File links open on the member's host; room links go to the room. */}
      <NativeChatLinkProviders links={{ onLinkClick, openFile }}>
        <section
          data-group-turn={turn.operationId}
          data-group-bot={turn.botId}
          data-native-chat-sender-name={turn.botName}
          data-native-chat-sender-kind="bot"
          data-native-chat-sender-id={turn.botId}
          className="space-y-4"
          onKeyDown={(event) => closeNativeChatSubagentOnEscape(event, subagentKey)}
        >
          <NativeChatWorkingStatus
            bot={{
              name: turn.botName,
              src,
              fallback: botInitial(turn.botName),
              showName: true,
              ...(upload?.drawing ? { upload, avatar: bot.avatar } : {}),
              ...(dawnPuff ? { dawnPuff: true } : {})
            }}
            {...status}
            loader={
              membershipEnded || rejection
                ? undefined
                : waiting
                  ? nativeChatLoaderState({ kind: 'run', stage: 'queued' })
                  : working
                    ? nativeChatLoaderState({ kind: 'run', stage: 'working' })
                    : undefined
            }
            pendingLabel={pendingLabel}
            workedSeconds={membershipEnded || waiting || rejection ? 0 : status.workedSeconds}
            expanded={expanded}
            onToggleExpanded={lifecycle ? () => onToggleExpanded(turn.operationId) : undefined}
            actions={
              <>
                {!turn.revoked && !rejection && (working || waiting) ? (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('bots.groups.stopValue', 'Stop {{value0}}', {
                      value0: turn.botName
                    })}
                    onClick={() => onStop(turn.botId)}
                  >
                    <Square className="size-3" />
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('bots.groups.replyToValue', 'Reply to {{value0}}', {
                    value0: turn.botName
                  })}
                  onClick={() => onReply(turn.botId)}
                >
                  <Reply className="size-3.5" />
                </Button>
              </>
            }
          />
          {rejection ? (
            <p role="alert" className="text-sm text-chat-warning [overflow-wrap:anywhere]">
              {rejection}
            </p>
          ) : null}
          {scope.bar}
          {scope.lead}
          <NativeChatBotAnswerContext value>
            <NativeChatTranscriptRowStack slots={rows} context={context} />
          </NativeChatBotAnswerContext>
        </section>
      </NativeChatLinkProviders>
    </BotGroupTranscriptOwner>
  )
})
