import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { BotOnHost } from '@/lib/bot-hosts'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { selectFocusedTab } from '@/lib/focused-chat-workers'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import type { Bot } from '../../../../../shared/bot-types'
import { acknowledgeBotItem } from './bot-task-mail-read'
import {
  parseBotItemEventId,
  type BotItem,
  type BotItemStatus
} from '../../../../../shared/bots/bot-items'
import { useBotItemQuestionSteps } from './use-bot-item-question-steps'
import type { BotItemHeldAnswer } from '../../../../../shared/bots/bot-item-held-answers'
import { NativeChatJumpToLatest } from '../../native-chat/viewport/scroll/NativeChatJumpToLatest'
import { NativeChatPaneFileDropSurface } from '../../native-chat/attachments/intake/NativeChatPaneFileDropSurface'
import {
  NativeChatMarkdownImageOwnerContext,
  type NativeChatMarkdownImageOwner
} from '../../native-chat/media/images/native-chat-markdown-image-owner'
import { NativeChatTextAttachmentScope } from '../../native-chat/media/text/NativeChatTextAttachments'
import { botErrorMessage } from '../bot-presentation'
import { useBotTranscriptFollow } from '../use-bot-transcript-follow'
import { useBotGroupFileContexts } from '../BotGroupTranscriptOwner'
import { LinkActionPopover } from '@/components/link-actions/LinkActionPopover'
import { NativeChatFileLinkExistenceContext } from '../../native-chat/links/actions/native-chat-file-link-existence'
import { NativeChatLinkProviders } from '../../native-chat/links/actions/NativeChatLinkProviders'
import { NativeChatLinkPeekProvider } from '../../native-chat/links/previews/native-chat-link-peek-context'
import { useNativeChatLinkActions } from '../../native-chat/links/actions/use-native-chat-link-actions'
import { BotItemLinkHomeContext } from './bot-item-link-resolution'
import { BotItemDirectory } from './BotItemActivityCard'
import { BotItemActivityList } from './BotItemActivityList'
import { BotItemWorkingRow } from './BotItemWorkingRow'
import { botItemShowsWorking } from '../../../../../shared/bots/bot-item-working'
import { useBotItemSharedActivity } from './BotItemSharedActivity'
import { useBotItemStatusNotes } from './BotItemStatusNoteDialog'
import { BotItemClampedText } from './BotItemClampedText'
import { BotItemCommentBox, type BotItemCommentBoxHandle } from './BotItemCommentBox'
import { NativeChatSelectionQuote } from '../../native-chat/selection-quotes/NativeChatSelectionQuote'
import { useLoadInitialBotItemQuestion } from './bot-item-comment-reveal'
import { BotItemHeader } from './BotItemHeader'
import {
  botTakesDismiss,
  dismissBotItems,
  setBotItemAutoClose,
  setBotItemsStatus
} from './bot-item-bulk-writes'
import { useBotItemSnoozing } from './BotItemSnooze'
import type { BotItemViewRead } from './use-bot-item-view'
import { useBotItemPendingComments } from './use-bot-item-pending-comments'
import { BotItemsReadFailed } from './BotItemsReadFailed'
import { BotItemNavRow } from './BotItemStepper'
import { BotItemCloseNote } from './BotItemCloseNote'
import { BotItemQuietDeliveryHint, botItemQuietDeliveryId } from './BotItemQuietDelivery'
import { BotItemAssigneeRow, useBotItemHostOwnership } from './BotItemAssigneeMenu'
import { BotItemChatLink } from './BotItemChatLink'
import { BotItemOngoingGoalButton } from './BotItemOngoingGoal'
import { useBotItemChatTarget } from './use-bot-item-chat-target'
import { BOT_ITEM_GUTTER as GUTTER } from './bot-item-gutter'
const NO_FOLDERS: never[] = []

/** The open item, from a read the caller owns. */
export function BotItemBody({
  bot: viewBot,
  view,
  item,
  notice,
  deleted = false,
  takeFocus,
  commentRef,
  nav
}: {
  bot: Bot & BotOnHost
  view: BotItemViewRead
  item: BotItem
  notice?: React.ReactNode
  /** Gone from the host: shown as last read, with no status or comment. */
  deleted?: boolean
  takeFocus?: () => boolean
  /** Where the comment box's handle goes, for the pane's type-to-focus. */
  commentRef?: React.RefObject<BotItemCommentBoxHandle | null>
  /** The previous / next arrows, for the comment box's tool row. */
  nav?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const { directory, owningBot } = useBotItemHostOwnership(viewBot, item.owner.botId)
  const bot = viewBot.itemsPeopleScope ? viewBot : owningBot
  const snoozing = useBotItemSnoozing(bot)
  const pane = useRef<HTMLDivElement | null>(null)
  const ownComment = useRef<BotItemCommentBoxHandle | null>(null)
  const comment = commentRef ?? ownComment
  // Shown on open or a step: typing then reaches the comment box without a click. Deleted, its comment box
  // goes, and focus it held comes here.
  useEffect(() => {
    if (takeFocus?.()) {
      pane.current?.focus({ preventScroll: true })
    }
  }, [takeFocus, deleted])
  const { chat, chatTitle } = useBotItemChatTarget(bot, item, view.events)
  const setStatus = (to: BotItemStatus, reason?: string): void =>
    void setBotItemsStatus(bot, [item.uid], to, reason).catch((error: unknown) =>
      toast.error(botErrorMessage(error))
    )
  const notes = useBotItemStatusNotes((_items, to, note) => setStatus(to, note))
  const pending = useBotItemPendingComments(viewBot, item.uid, view.events, item)
  // A teammate's shared copy, a paused bot or a deleted item wakes no one.
  const working = botItemShowsWorking({
    item,
    events: view.events,
    sending: pending.shown.some((entry) => !entry.failed),
    wakes: !deleted && !viewBot.itemsPeopleScope && !bot.paused
  })
  const [activityMounted, setActivityMounted] = useState(false)
  const othersLast = parseBotItemEventId(item.othersLastEventId) ?? 0
  const owner = item.owner.botId
  const hostId = bot.hostId
  useEffect(() => {
    if (!deleted) {
      acknowledgeBotItem({ id: owner, hostId }, item.uid, othersLast)
    }
  }, [deleted, owner, hostId, item.uid, othersLast])
  // Queue one interruptible mount so store updates cannot keep Activity waiting in a new lane.
  useEffect(() => {
    startTransition(() => setActivityMounted(true))
  }, [])
  const shared = useBotItemSharedActivity(bot, item, deleted)
  const follow = useBotTranscriptFollow({
    transcriptKey: item.uid,
    itemCount:
      view.events.length + pending.shown.length + shared.questions.length + (working ? 1 : 0),
    isWorking: false,
    isVisible: true,
    preserveReaderOnViewportResize: true
  })
  const { scrollRef, contentRef, scrollerProps, showJump, jumpToLatest, leaveEnd } = follow
  // From the comment box or a quick reply: shown at once, then sent to the host.
  const sendComment: Parameters<typeof useBotItemQuestionSteps>[3] = (
    text,
    paths = [],
    ...rest
  ) => {
    jumpToLatest('send')
    pending.send(text, paths, view.events.at(-1)?.id ?? item.lastEventId, ...rest)
  }
  const sendLatest = useLatestHandler(sendComment)
  // Resolve links from the bot's folder and retain its focused group for explicit tab actions.
  const sourceTabId = useAppStore(
    (state) => selectFocusedTab(state, folderWorkspaceKey(bot.folderWorkspaceId))?.id ?? ''
  )
  const fileContext = useBotGroupFileContexts(NO_FOLDERS, bot, sourceTabId).get(bot.id)
  const runtimeContext = fileContext?.runtimeContext
  const attachTo = useMemo(
    () =>
      runtimeContext?.worktreeId
        ? {
            worktreeId: runtimeContext.worktreeId,
            runtimeEnvironmentId: runtimeTargetEnvironmentId(runtimeContext.target)
          }
        : null,
    [runtimeContext]
  )
  const imageOwner = useMemo(
    (): NativeChatMarkdownImageOwner => ({
      fileLinkContext: fileContext?.fileLinkContext ?? null,
      runtimeContext: runtimeContext ?? null,
      isVisible: true
    }),
    [fileContext?.fileLinkContext, runtimeContext]
  )
  // `waitingLine`: the question the comment box names, until a reply is on its way.
  const { steps, sent, failed, quick, fromBox, answerNone, answerWaiting, waitingLine, replyMark } =
    useBotItemQuestionSteps(viewBot, item, view.events, sendLatest, pending.shown, view.eventsRead)
  const questionId = item.waitingAsk ?? item.question?.eventId
  const canDismiss = botTakesDismiss(bot)
  const dismiss = useLatestHandler((): void => {
    void dismissBotItems(bot, [item.uid], questionId ? { [item.uid]: questionId } : {}).catch(
      (error: unknown) => toast.error(botErrorMessage(error))
    )
  })
  const quietDelivery = botItemQuietDeliveryId(item) !== null
  const requestChanges = useLatestHandler((): void => {
    setStatus('working')
    // What to change is the owner's to say, in the comment box.
    comment.current?.focus()
  })
  const quickReplies = useMemo(
    () =>
      deleted
        ? undefined
        : {
            send: quick,
            edit: (text: string) => {
              answerWaiting()
              comment.current?.fill(text)
            },
            restore: (answer: BotItemHeldAnswer, plain?: boolean) => {
              // A comment of its own answers no line, whatever the box names next.
              const bind = plain ? answerNone : answerWaiting
              bind()
              return comment.current?.restore(answer, plain) ?? false
            },
            type: (words?: string) => {
              answerWaiting()
              comment.current?.answer(words)
            },
            steps,
            failed,
            sent,
            ...(canDismiss ? { dismiss } : {}),
            ...(quietDelivery ? { requestChanges } : {})
          },
    [
      deleted,
      comment,
      quick,
      answerNone,
      answerWaiting,
      steps,
      sent,
      failed,
      canDismiss,
      dismiss,
      quietDelivery,
      requestChanges
    ]
  )
  useLoadInitialBotItemQuestion(questionId, view)
  const links = useNativeChatLinkActions(fileContext?.fileLinkContext ?? null, pane, {
    sessionId: null,
    isVisible: true
  })
  const linkHome = useMemo(() => ({ bot, group: false }), [bot])
  return (
    <BotItemLinkHomeContext value={linkHome}>
      <div
        ref={pane}
        // Clicking the item's text focuses the pane, so typing after it still reaches the box.
        tabIndex={-1}
        data-bot-item-focus-home=""
        className="flex min-h-0 flex-1 flex-col outline-none"
      >
        {notice}
        {view.failed ? <BotItemsReadFailed onRetry={view.retry} /> : null}
        {/* Pasted-text and file pills open their preview from the bot's host; files drop anywhere here. */}
        <NativeChatMarkdownImageOwnerContext value={imageOwner}>
          <NativeChatTextAttachmentScope enabled>
            {/* A size container: the comment box caps its height to a share of this pane's (`cqh`). */}
            <NativeChatPaneFileDropSurface className="relative flex min-h-0 flex-1 flex-col [container-type:size]">
              {/* Links in the text and the header chips find their repo from the bot's folder on its own host. */}
              <NativeChatLinkPeekProvider
                fileLinkContext={fileContext?.fileLinkContext ?? null}
                hostId={bot.hostId}
              >
                <NativeChatFileLinkExistenceContext value={fileContext?.existence ?? null}>
                  <NativeChatLinkProviders links={links}>
                    <div className="relative flex min-h-0 flex-1 flex-col">
                      <div
                        ref={scrollRef}
                        {...scrollerProps}
                        className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
                      >
                        <BotItemHeader
                          bot={bot}
                          item={item}
                          chatTitle={chatTitle}
                          deleted={deleted}
                          onStatus={(to) => notes.move([item], to)}
                          onAutoClose={(autoClose) =>
                            void setBotItemAutoClose(bot, item.uid, autoClose).catch(
                              (error: unknown) => toast.error(botErrorMessage(error))
                            )
                          }
                          snoozing={snoozing}
                          scrollRef={scrollRef}
                        />
                        <div ref={contentRef} className={`flex flex-col gap-2.5 pt-2 ${GUTTER}`}>
                          {item.description ? (
                            <BotItemClampedText
                              text={item.description}
                              clampClassName="max-h-[57px]"
                              // Opening the description above the Activity must not follow it to the end.
                              onToggle={leaveEnd}
                            />
                          ) : null}
                          {item.status === 'canceled' || item.status === 'done' ? (
                            <BotItemCloseNote item={item} />
                          ) : null}
                          {deleted ? null : <BotItemOngoingGoalButton bot={bot} item={item} />}
                          {quietDelivery && !deleted ? (
                            <BotItemQuietDeliveryHint bot={bot} />
                          ) : null}
                          <dl className="grid grid-cols-[76px_minmax(0,1fr)] items-start gap-x-2 gap-y-0.5 text-xs @max-[284px]:grid-cols-[68px_minmax(0,1fr)]">
                            <BotItemAssigneeRow
                              bot={bot}
                              item={item}
                              disabled={deleted || Boolean(viewBot.itemsPeopleScope)}
                            />
                            <dt className="leading-6 text-muted-foreground">
                              {t('bots.items.field.chat', 'Chat')}
                            </dt>
                            <dd className="flex h-6 items-center">
                              <BotItemChatLink bot={bot} chat={chat} title={chatTitle} />
                            </dd>
                            {item.doneMeans ? (
                              <>
                                <dt className="leading-[18px] text-muted-foreground">
                                  {t('bots.items.field.doneMeans', 'Done means')}
                                </dt>
                                <dd className="leading-[18px] text-foreground [overflow-wrap:anywhere]">
                                  {item.doneMeans}
                                </dd>
                              </>
                            ) : null}
                          </dl>
                          {shared.links}
                          <section className="pb-5">
                            <h3 className="mb-1.5 text-2xs font-semibold text-muted-foreground">
                              {t('bots.items.view.activity', 'Activity')}
                            </h3>
                            {view.hasEarlier ? (
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => {
                                  leaveEnd()
                                  view.loadEarlier()
                                }}
                              >
                                {t('bots.items.view.showEarlier', 'Show earlier')}
                              </Button>
                            ) : null}
                            {/* From the list's row, the Activity shows once read: never a false "No comments". */}
                            {view.eventsRead && activityMounted ? (
                              <BotItemDirectory value={directory}>
                                <BotItemActivityList
                                  bot={bot}
                                  item={item}
                                  events={view.events}
                                  mirrored={shared.questions}
                                  pending={pending}
                                  quickReplies={quickReplies}
                                  onRevealHistory={leaveEnd}
                                  footer={working ? <BotItemWorkingRow bot={bot} /> : null}
                                />
                              </BotItemDirectory>
                            ) : null}
                          </section>
                        </div>
                      </div>
                      {/* A soft edge over the comment box: activity scrolling under it reads as more below. */}
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-4 bg-linear-to-b from-transparent to-[var(--bot-item-surface,var(--sidebar))]"
                      />
                      <NativeChatJumpToLatest visible={showJump} onJump={jumpToLatest} />
                    </div>
                  </NativeChatLinkProviders>
                </NativeChatFileLinkExistenceContext>
              </NativeChatLinkPeekProvider>
              <LinkActionPopover
                request={links.linkActionRequest}
                onClose={links.closeLinkActions}
              />
              <NativeChatSelectionQuote rootRef={pane} composerRef={comment} enabled={!deleted} />
              {deleted ? (
                nav && <BotItemNavRow nav={nav} />
              ) : (
                <BotItemCommentBox
                  ref={comment}
                  bot={viewBot}
                  item={item}
                  attachTo={attachTo}
                  nav={nav}
                  question={waitingLine}
                  replyMark={replyMark}
                  onSend={fromBox}
                />
              )}
            </NativeChatPaneFileDropSurface>
          </NativeChatTextAttachmentScope>
        </NativeChatMarkdownImageOwnerContext>
        {notes.dialog}
        {snoozing.dialog}
      </div>
    </BotItemLinkHomeContext>
  )
}
