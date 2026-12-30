// One delegation or discussion opened from the panel, laid out as an opened bot item: number, title and
// status at the top, who takes part, then everything that led to where it stands.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BotIdSchema } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { DiscussionView } from '../../../../shared/conversations/discussion'
import { AccountIdSchema, type AccountId } from '../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { formatBotItemNumber } from '../../../../shared/bots/bot-items'
import { useBotTranscriptFollow } from '../bots/use-bot-transcript-follow'
import { BotItemClampedText } from '../bots/items/BotItemClampedText'
import { BotItemCommentBox } from '../bots/items/BotItemCommentBox'
import { BotItemPaneFrame, type BotItemPaneSlots } from '../bots/items/BotItemPane'
import { BotItemStatusGlyph } from '../bots/items/BotItemStatusGlyph'
import { BotItemNavRow } from '../bots/items/BotItemStepper'
import { BOT_ITEM_GUTTER } from '../bots/items/bot-item-gutter'
import { botItemStatusName } from '../bots/items/bot-item-status-name'
import { NativeChatMessageTimestamp } from '../native-chat/messages/rows/NativeChatMessageTimestamp'
import { NativeChatJumpToLatest } from '../native-chat/viewport/scroll/NativeChatJumpToLatest'
import { DiscussionActionRow } from '../people/delegations/DiscussionActionRow'
import { DiscussionPairAvatar } from '../people/delegations/DiscussionPairAvatar'
import { discussionPairOf, discussionStatusText } from '../people/delegations/discussion-status'
import { useDiscussionControls } from '../people/delegations/use-discussion-controls'
import { delegationAskKind, delegationAskShape, splitDelegationAsk } from './delegation-item-ask'
import {
  bot,
  delegationFrom,
  delegationTo,
  timeOf,
  type ChainActor
} from './delegation-item-chain-step'
import { useComposerBotMention } from './composer-bot-mention'
import { DelegationAskCard } from './DelegationAskCard'
import { delegationItemStatus } from './delegation-panel-fusion'
import type { ParticipantOf } from './delegation-participants'
import { DelegationItemStep } from './DelegationItemStep'
import type { DelegationParticipantDisplay, InlineDelegationActions } from './InlineDelegationBlock'
import { DelegationParticipantAvatar } from './InlineDelegationSlots'
import { DiscussionItemBody } from './discussion/DiscussionItemBody'
import { useDelegationItemComment } from './use-delegation-item-comment'
import { useDelegationItemHistory } from './use-delegation-item-history'
import type { DelegationItemWalk } from './use-delegation-item-walk'

export type DelegationItemPaneProps = {
  delegation: DelegationView
  number: number
  viewerAccountId: AccountId
  kind: 'direct' | 'group'
  participantOf: ParticipantOf
  /** Whether this bot takes the viewer's mentions. */
  canMention: (botId: string) => boolean
  walk: DelegationItemWalk
  busy: boolean
  actions: InlineDelegationActions
  onBack: () => void
}

export function DelegationItemPane({
  walk,
  onBack,
  ...item
}: DelegationItemPaneProps): React.JSX.Element {
  return (
    <BotItemPaneFrame walk={walk} offline={false} onBack={onBack}>
      {(slots) => {
        const { id, discussion } = item.delegation
        return discussion && discussion.revision >= 2 ? (
          <DiscussionItemBody key={id} {...item} discussion={discussion} slots={slots} />
        ) : (
          <DelegationItemBody key={id} {...item} slots={slots} />
        )
      }}
    </BotItemPaneFrame>
  )
}

function DelegationItemBody({
  delegation,
  number,
  viewerAccountId,
  kind,
  participantOf,
  canMention,
  busy,
  actions,
  slots
}: Omit<DelegationItemPaneProps, 'walk' | 'onBack'> & {
  slots: BotItemPaneSlots
}): React.JSX.Element {
  const t = useTranslate()
  const { discussion } = delegation
  const { steps, loading, failed, retry } = useDelegationItemHistory(delegation, kind)
  const nameOf = (actor: ChainActor): string => participantOf(actor)?.name ?? ''
  const from = participantOf(delegationFrom(delegation))
  const to = participantOf(delegationTo(delegation))
  const title = discussion?.topic.trim() || delegation.subject
  const status = delegationItemStatus(delegation, viewerAccountId)
  const viewerName = nameOf({ kind: 'person', accountId: viewerAccountId })
  const askKind = delegationAskKind(delegation, viewerAccountId)
  const { history, source } = splitDelegationAsk(steps, askKind, viewerAccountId)
  const ownBotId =
    viewerAccountId === delegation.fromAccountId ? delegation.fromBotId : delegation.toBotId
  const ownBot =
    ownBotId && [delegation.fromAccountId, delegation.toAccountId].includes(viewerAccountId)
      ? participantOf(bot(ownBotId))
      : null
  // A request comes from whoever made it; a stopped discussion is put to its owner by their own bot.
  const asker = source ? participantOf(source.actor) : askKind === 'request' ? from : ownBot

  const { comment, nav, onShown } = slots
  useLayoutEffect(() => {
    onShown({ uid: delegation.id, title })
  }, [delegation.id, onShown, title])
  // An answered card leaves with the button that was pressed; the keys still belong to the item.
  const root = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (document.activeElement === document.body) {
      root.current?.focus({ preventScroll: true })
    }
  }, [askKind])
  const mentionBot = useComposerBotMention(delegation.conversationId)
  const onRequestChanges =
    ownBot && mentionBot
      ? () => mentionBot({ botId: BotIdSchema.parse(ownBot.id), name: ownBot.name })
      : undefined
  const say = useDelegationItemComment({
    delegation,
    number,
    kind,
    askKind,
    viewerAccountId,
    participantOf,
    canMention,
    actions
  })
  const { scrollRef, contentRef, scrollerProps, showJump, jumpToLatest } = useBotTranscriptFollow({
    transcriptKey: delegation.id,
    itemCount: history.length + (askKind ? 1 : 0),
    isWorking: false,
    isVisible: true,
    preserveReaderOnViewportResize: true
  })
  const sendComment = say
    ? (text: string): null => {
        jumpToLatest('send')
        void say.comment(text)?.then((arrived) => {
          // Unless another item is open by now, what did not arrive goes back in the box.
          if (!arrived && root.current) {
            comment.current?.answer(text)
          }
        })
        return null
      }
    : null
  // Anything else is decided on the card: what the box sends about it is a comment.
  const question =
    askKind === 'answer' || askKind === 'request'
      ? (delegationAskShape(askKind, delegation.questionText, t).decisions[0] ?? null)
      : null

  // Who paused or ended it, which only its history says.
  const last = steps.findLast(({ kind: step }) => ['paused', 'ended', 'declined'].includes(step))
  const lastPerson = last?.actor.kind === 'person' ? last.actor : null
  const actorId = lastPerson ? AccountIdSchema.safeParse(lastPerson.accountId) : null
  const line = discussion
    ? discussionStatusText({
        delegation,
        discussion,
        pair: discussionPairOf(delegation, {
          bot: (botId) => nameOf({ kind: 'bot', botId }),
          person: (accountId) => nameOf({ kind: 'person', accountId })
        }),
        viewerAccountId,
        actor:
          lastPerson && actorId?.success
            ? { accountId: actorId.data, name: nameOf(lastPerson) }
            : null,
        t
      })
    : null
  // A discussion's other two members are the people the bots speak for.
  const people = discussion
    ? [delegation.fromAccountId, delegation.toAccountId].map((accountId) =>
        participantOf({ kind: 'person', accountId })
      )
    : []
  const shown = (
    entry: DelegationParticipantDisplay | null
  ): entry is DelegationParticipantDisplay => entry !== null
  const participants = [from, to, ...people].filter(shown)

  return (
    // A size container: the comment box caps its height to a share of this pane's (`cqh`).
    <div
      ref={root}
      tabIndex={-1}
      data-delegation-item={delegation.id}
      className="relative flex min-h-0 flex-1 flex-col outline-none [container-type:size]"
    >
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          {...scrollerProps}
          className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto scroll-stable [overflow-anchor:none]"
        >
          {/* Who takes part stays with the title, whole, however far the activity scrolls. */}
          <div className="sticky top-0 z-10 bg-[var(--bot-item-surface,var(--sidebar))] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-[var(--bot-item-surface,var(--sidebar))] after:to-transparent">
            <div
              className={cn(
                'flex flex-col gap-1 border-b border-border/60 pt-0.5 pb-2',
                BOT_ITEM_GUTTER
              )}
            >
              <h2
                title={title}
                className="line-clamp-2 break-words text-sm font-semibold leading-[19px] text-foreground"
              >
                <span className="font-normal tabular-nums text-muted-foreground">
                  {formatBotItemNumber(number)}
                </span>{' '}
                {title}
              </h2>
              <div className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
                <span
                  data-delegation-item-status={status}
                  className="flex h-6 shrink-0 items-center gap-1 text-xs font-medium text-foreground"
                >
                  <BotItemStatusGlyph status={status} />
                  {botItemStatusName(status, t)}
                </span>
                {/* What the viewer's own card asks is not said twice. */}
                {line && askKind !== 'approval' ? (
                  <span title={line} className="min-w-0 truncate" data-discussion-status="">
                    {line}
                  </span>
                ) : null}
                <NativeChatMessageTimestamp
                  timestamp={Date.parse(delegation.createdAt)}
                  className={cn('shrink-0 text-2xs text-muted-foreground', !askKind && 'ml-auto')}
                />
              </div>
              {discussion && !askKind ? (
                <DiscussionItemControls
                  delegation={delegation}
                  discussion={discussion}
                  viewerAccountId={viewerAccountId}
                  viewerName={viewerName}
                  onRequestChanges={onRequestChanges}
                />
              ) : null}
            </div>
            <div className={cn('pt-2 pb-1', BOT_ITEM_GUTTER)}>
              <dl className="grid grid-cols-[76px_minmax(0,1fr)] items-start gap-x-2 text-xs">
                <dt className="leading-6 text-muted-foreground">
                  {t('conversations.item.participants', 'Participants')}
                </dt>
                <dd className="flex min-w-0 flex-wrap gap-x-3" data-delegation-participants="">
                  {participants.map((participant) => (
                    <span
                      key={`${participant.kind}:${participant.id}`}
                      className="flex h-6 min-w-0 items-center gap-1.5 text-foreground"
                    >
                      <DelegationParticipantAvatar participant={participant} size="row" />
                      <span className="min-w-0 truncate">{participant.name}</span>
                    </span>
                  ))}
                </dd>
              </dl>
            </div>
          </div>
          <div ref={contentRef} className={cn('flex flex-col gap-2.5 pt-1.5', BOT_ITEM_GUTTER)}>
            {!discussion && delegation.details.trim() ? (
              <BotItemClampedText text={delegation.details} clampClassName="max-h-[57px]" />
            ) : null}
            <section className="pb-5">
              <h3 className="mb-1.5 text-2xs font-semibold text-muted-foreground">
                {t('bots.items.view.activity', 'Activity')}
              </h3>
              <div
                role="list"
                aria-label={t('bots.items.view.activity', 'Activity')}
                className="@container/item-activity relative flex flex-col before:absolute before:inset-y-2 before:left-[21.5px] before:w-px before:bg-foreground/[0.08]"
              >
                {history.map((step) => {
                  const actor = participantOf(step.actor)
                  return (
                    <DelegationItemStep
                      key={step.key}
                      step={step}
                      name={actor?.name ?? null}
                      avatar={
                        actor ? (
                          <DelegationParticipantAvatar participant={actor} size="item" />
                        ) : from && to ? (
                          <DiscussionPairAvatar sender={from} receiver={to} size="item" />
                        ) : null
                      }
                      target={step.target ? nameOf(step.target) : ''}
                      status={line ?? ''}
                      question={delegation.purpose === 'question'}
                      viewerIsActor={
                        step.actor.kind === 'person' && step.actor.accountId === viewerAccountId
                      }
                    />
                  )
                })}
                {askKind ? (
                  <DelegationAskCard
                    key={askKind}
                    delegation={delegation}
                    kind={askKind}
                    asker={asker}
                    at={
                      source?.at ??
                      timeOf(askKind === 'request' ? delegation.createdAt : delegation.updatedAt) ??
                      0
                    }
                    context={askKind === 'approval' ? (source?.text ?? '') : ''}
                    viewerAccountId={viewerAccountId}
                    viewerName={viewerName}
                    busy={busy}
                    actions={actions}
                    comment={comment}
                    onRequestChanges={onRequestChanges}
                    say={say?.answer ?? null}
                  />
                ) : null}
              </div>
              {failed ? (
                <div className="flex items-center gap-1.5 px-3 pt-1 text-xs text-muted-foreground">
                  {t('conversations.item.loadFailed', "Couldn't load all of the activity.")}
                  <Button type="button" variant="ghost-muted" size="xs" onClick={retry}>
                    {t('people.discussion.retry', 'Try again')}
                  </Button>
                </div>
              ) : loading ? (
                <p className="px-3 pt-1 text-xs text-muted-foreground">
                  {t('conversations.item.loading', 'Loading activity…')}
                </p>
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
      {sendComment ? (
        <BotItemCommentBox
          ref={comment}
          wordsOnly
          bot={{
            id: delegation.id,
            name: title,
            hostId: LOCAL_EXECUTION_HOST_ID,
            folderWorkspaceId: '',
            agent: 'claude'
          }}
          item={{
            uid: viewerAccountId,
            number,
            chat: { id: delegation.conversationId, kind: 'chat', title: null }
          }}
          attachTo={null}
          nav={nav}
          question={
            question
              ? {
                  id: delegation.id,
                  eventId: delegation.id,
                  line: question.question,
                  replies: question.replies.length > 0
                }
              : null
          }
          onSend={sendComment}
        />
      ) : nav ? (
        <BotItemNavRow nav={nav} />
      ) : null}
    </div>
  )
}

/** What the viewer can do with a discussion that waits for nothing from them. */
function DiscussionItemControls({
  delegation,
  discussion,
  viewerAccountId,
  viewerName,
  onRequestChanges
}: Pick<DelegationItemPaneProps, 'delegation' | 'viewerAccountId'> & {
  discussion: DiscussionView
  viewerName: string
  onRequestChanges?: () => void
}): React.JSX.Element {
  const controls = useDiscussionControls(delegation, viewerName)
  return (
    <div className="-ml-1.5 flex flex-wrap empty:hidden">
      <DiscussionActionRow
        delegation={delegation}
        discussion={discussion}
        viewerAccountId={viewerAccountId}
        viewerIsGroupAdmin={false}
        busy={controls.busy}
        actions={{ ...controls.actions, onRequestChanges }}
      />
    </div>
  )
}
