// One item, in the list's place: a frozen header (title, status, links), then the description
// (clamped), chat, done means and activity scrolling under it, and a comment box that wakes its chat.
// BotItemPane holds it under the back row and sends typing from anywhere in it to the comment box.
// The comment box always stays at the bottom: a reply to the agent's question is a comment, typed there
// or picked from the question's quick replies.
import { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { takePendingBotItemPaneFlash } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { BotOnHost } from '@/lib/bot-hosts'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { selectFocusedTab } from '@/lib/focused-chat-workers'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import type { Bot } from '../../../../../shared/bot-types'
import { markTaskMailRead } from './bot-task-mail-read'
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
import { NativeChatLinkClickContext } from '../../native-chat/links/actions/native-chat-link-click-context'
import { NativeChatLinkPeekProvider } from '../../native-chat/links/previews/native-chat-link-peek-context'
import { useNativeChatLinkActions } from '../../native-chat/links/actions/use-native-chat-link-actions'
import { BotItemLinkHomeContext } from './bot-item-link-resolution'
import { BotItemDirectory } from './BotItemActivityCard'
import { BotItemActivityList } from './BotItemActivityList'
import { SharedTaskRequests } from './SharedTaskRequests'
import { useBotItemStatusNotes } from './BotItemStatusNoteDialog'
import { BotItemClampedText } from './BotItemClampedText'
import { BotItemCommentBox, type BotItemCommentBoxHandle } from './BotItemCommentBox'
import { NativeChatSelectionQuote } from '../../native-chat/selection-quotes/NativeChatSelectionQuote'
import { useScrollToInitialBotItemQuestion } from './bot-item-comment-reveal'
import { BotItemHeader } from './BotItemHeader'
import { setBotItemsStatus } from './use-bot-items'
import { useBotItemSnoozing } from './BotItemSnooze'
import { useBotItemView, type BotItemViewRead } from './use-bot-item-view'
import { useBotItemPendingComments } from './use-bot-item-pending-comments'
import { BotItemsReadFailed } from './BotItemsReadFailed'
import { BotItemNavRow } from './BotItemStepper'
import { BotItemLoading, BotItemUnread } from './BotItemLoading'
import { BotItemCloseNote } from './BotItemCloseNote'
import {
  BotItemAssigneeRow,
  useBotItemHostOwnership,
  useFollowReassignedItem
} from './BotItemAssigneeMenu'
import { BotItemChatLink } from './BotItemChatLink'
import { useBotItemChatTarget } from './use-bot-item-chat-target'
import { BOT_ITEM_GUTTER as GUTTER } from './bot-item-gutter'

const NO_FOLDERS: never[] = []

export function BotItemView({
  bot,
  uid,
  listed,
  takeFocus,
  commentRef,
  nav,
  flashable = true,
  onShown,
  onLoading,
  onGone
}: {
  bot: Bot & BotOnHost
  uid: string
  listed?: BotItem
  commentRef?: React.RefObject<BotItemCommentBoxHandle | null>
  /** Whether the item should take focus as it shows (nothing else in the pane holds it). */
  takeFocus?: () => boolean
  /** The previous / next arrows, for the comment box's tool row. */
  nav?: React.ReactNode
  /** Whether opening this item flashes this view's rim (false for transient inbox popovers). */
  flashable?: boolean
  /** Called once, when the item first shows. */
  onShown?: (item: BotItem) => void
  onLoading?: () => (() => void) | undefined
  onGone?: (uid: string) => void
}): React.JSX.Element {
  const paneRef = useRef<HTMLDivElement | null>(null)
  const view = useBotItemView(bot, uid, listed)
  const { deleted, item } = view
  useFollowReassignedItem(bot, item?.owner.botId, uid)
  useEffect(() => {
    if (deleted) {
      onGone?.(uid)
    }
  }, [deleted, onGone, uid])
  // Once per mount (the view is keyed by item), and once under a replayed effect too.
  const told = useRef(false)
  useEffect(() => {
    if (item && !told.current) {
      told.current = true
      onShown?.(item)
    }
    return !item && !view.failed && !deleted ? onLoading?.() : undefined
  }, [item, onShown, view.failed, deleted, onLoading])
  useLayoutEffect(() => {
    if (flashable && paneRef.current) {
      takePendingBotItemPaneFlash(uid, paneRef.current)
    }
  })
  return (
    <div
      ref={paneRef}
      data-bot-item-pane-uid={flashable ? uid : undefined}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {!item ? (
        <BotItemUnread takeFocus={takeFocus} failed={view.failed} deleted={deleted} nav={nav}>
          {deleted ? <BotItemDeletedNotice /> : null}
          {view.failed ? <BotItemsReadFailed onRetry={view.retry} /> : null}
          {!view.failed && !deleted ? <BotItemLoading /> : null}
        </BotItemUnread>
      ) : (
        <BotItemBody
          bot={bot}
          view={view}
          item={item}
          notice={deleted ? <BotItemDeletedNotice /> : null}
          deleted={deleted}
          takeFocus={takeFocus}
          commentRef={commentRef}
          nav={nav}
        />
      )}
    </div>
  )
}

export function BotItemDeletedNotice(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
      {t('bots.items.view.deleted', 'This item was deleted.')}
    </p>
  )
}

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
  const pending = useBotItemPendingComments(viewBot, item.uid, view.events)
  const [activityMounted, setActivityMounted] = useState(false)
  useEffect(() => {
    if (!activityMounted || !view.eventsRead) {
      return
    }
    const latest = view.events.findLast((event) => typeof event.data.botMailId === 'string')
    if (latest) {
      markTaskMailRead(bot, item.uid, parseBotItemEventId(latest.id) ?? 0)
    }
  }, [activityMounted, view.eventsRead, view.events, bot, item.uid])
  // Queue one interruptible mount so store updates cannot keep Activity waiting in a new lane.
  useEffect(() => {
    startTransition(() => setActivityMounted(true))
  }, [])
  const follow = useBotTranscriptFollow({
    itemCount: view.events.length + pending.shown.length,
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
    pending.send(text, paths, view.events.at(-1)?.id ?? item.lastEventId, ...rest)
    jumpToLatest()
  }
  const sendLatest = useLatestHandler(sendComment)
  // Comment and description links open as in chat, from the bot's folder; the panel has no tab of
  // its own, so opens place beside the bot workspace's focused tab, as a click in that chat would.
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
            sent
          },
    [deleted, comment, quick, answerNone, answerWaiting, steps, sent, failed]
  )
  const questionId = item.waitingAsk ?? item.question?.eventId
  useScrollToInitialBotItemQuestion(
    scrollRef,
    questionId,
    view,
    activityMounted,
    follow.scrollMessageToTop
  )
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
          <NativeChatPaneFileDropSurface className="flex min-h-0 flex-1 flex-col [container-type:size]">
            {/* Links in the text and the header chips find their repo from the bot's folder on its own host. */}
            <NativeChatLinkPeekProvider
              fileLinkContext={fileContext?.fileLinkContext ?? null}
              hostId={bot.hostId}
            >
              <NativeChatFileLinkExistenceContext value={fileContext?.existence ?? null}>
                <NativeChatLinkClickContext value={links.onLinkClick}>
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
                        <section className="pb-2">
                          <h3 className="mb-1.5 text-2xs font-semibold text-muted-foreground">
                            {t('bots.items.view.activity', 'Activity')}
                          </h3>
                          {view.hasEarlier ? (
                            <Button variant="ghost" size="xs" onClick={view.loadEarlier}>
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
                                pending={pending}
                                quickReplies={quickReplies}
                              />
                              {bot.hostId === 'local' &&
                              !item.people?.length &&
                              !item.chat.startedIn ? (
                                <SharedTaskRequests bot={bot} itemUid={item.uid} />
                              ) : null}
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
                </NativeChatLinkClickContext>
              </NativeChatFileLinkExistenceContext>
            </NativeChatLinkPeekProvider>
            <LinkActionPopover request={links.linkActionRequest} onClose={links.closeLinkActions} />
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
