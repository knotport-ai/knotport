// One delegation or discussion opened from the panel, laid out as an opened bot item: number, title and
// status at the top, who takes part, then everything that led to where it stands.
import { useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BotIdSchema } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { DiscussionView } from '../../../../shared/conversations/discussion'
import { AccountIdSchema, type AccountId } from '../../../../shared/conversations/people'
import { formatBotItemNumber } from '../../../../shared/bots/bot-items'
import { BotItemClampedText } from '../bots/items/BotItemClampedText'
import { BotItemPaneFrame } from '../bots/items/BotItemPane'
import { BotItemStatusGlyph } from '../bots/items/BotItemStatusGlyph'
import { BOT_ITEM_GUTTER } from '../bots/items/bot-item-gutter'
import { botItemStatusName } from '../bots/items/bot-item-status-name'
import type { BotItemWalkState } from '../bots/items/use-bot-item-walk'
import { NativeChatMessageTimestamp } from '../native-chat/messages/rows/NativeChatMessageTimestamp'
import { DiscussionActionRow } from '../people/delegations/DiscussionActionRow'
import { DiscussionPairAvatar } from '../people/delegations/DiscussionPairAvatar'
import { discussionPairOf, discussionStatusText } from '../people/delegations/discussion-status'
import { useDiscussionControls } from '../people/delegations/use-discussion-controls'
import { useComposerBotMention } from './composer-bot-mention'
import { delegationAskKind, splitDelegationAsk } from './delegation-item-ask'
import {
  bot,
  delegationFrom,
  delegationTo,
  timeOf,
  type ChainActor
} from './delegation-item-chain-step'
import { DelegationAskCard } from './DelegationAskCard'
import { delegationItemStatus } from './delegation-panel-fusion'
import type { ParticipantOf } from './delegation-participants'
import { DelegationItemStep } from './DelegationItemStep'
import type { DelegationParticipantDisplay, InlineDelegationActions } from './InlineDelegationBlock'
import { DelegationParticipantAvatar } from './InlineDelegationSlots'
import { useDelegationItemHistory } from './use-delegation-item-history'

const nothing = (): void => undefined
/** Opened by itself: there is no next or previous item to step to. */
const NO_WALK: BotItemWalkState = {
  uid: null,
  place: null,
  pending: false,
  failed: false,
  canStep: () => false,
  open: nothing,
  step: nothing,
  retry: nothing,
  markGone: nothing,
  close: () => null
}

export type DelegationItemPaneProps = {
  delegation: DelegationView
  number: number
  viewerAccountId: AccountId
  kind: 'direct' | 'group'
  participantOf: ParticipantOf
  busy: boolean
  actions: InlineDelegationActions
  onBack: () => void
}

export function DelegationItemPane({
  delegation,
  number,
  viewerAccountId,
  kind,
  participantOf,
  busy,
  actions,
  onBack
}: DelegationItemPaneProps): React.JSX.Element {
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

  // Opens on what it asks, which is last, as a bot item does; read once, it stays where the viewer is.
  const scroller = useRef<HTMLDivElement | null>(null)
  const opensOnAsk = useRef(askKind !== null)
  useLayoutEffect(() => {
    if (opensOnAsk.current && !loading) {
      opensOnAsk.current = false
      scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
    }
  }, [loading])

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
    <BotItemPaneFrame walk={NO_WALK} offline={false} onBack={onBack}>
      {() => (
        <div
          ref={scroller}
          data-delegation-item={delegation.id}
          className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto"
        >
          <div
            className={cn(
              'sticky top-0 z-10 flex flex-col gap-1 border-b border-border/60 bg-[var(--bot-item-surface,var(--sidebar))] pt-0.5 pb-2',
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
                ownBot={ownBot}
              />
            ) : null}
          </div>
          <div className={cn('flex flex-col gap-2.5 pt-2', BOT_ITEM_GUTTER)}>
            {!discussion && delegation.details.trim() ? (
              <BotItemClampedText text={delegation.details} clampClassName="max-h-[57px]" />
            ) : null}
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
                    ownBot={ownBot}
                    viewerAccountId={viewerAccountId}
                    viewerName={viewerName}
                    busy={busy}
                    actions={actions}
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
      )}
    </BotItemPaneFrame>
  )
}

/** What the viewer can do with a discussion that waits for nothing from them. */
function DiscussionItemControls({
  delegation,
  discussion,
  viewerAccountId,
  viewerName,
  ownBot
}: Pick<DelegationItemPaneProps, 'delegation' | 'viewerAccountId'> & {
  discussion: DiscussionView
  viewerName: string
  ownBot: DelegationParticipantDisplay | null
}): React.JSX.Element {
  const controls = useDiscussionControls(delegation, viewerName)
  const mentionBot = useComposerBotMention(delegation.conversationId)
  return (
    <div className="-ml-1.5 flex flex-wrap empty:hidden">
      <DiscussionActionRow
        delegation={delegation}
        discussion={discussion}
        viewerAccountId={viewerAccountId}
        viewerIsGroupAdmin={false}
        busy={controls.busy}
        actions={{
          ...controls.actions,
          ...(ownBot && mentionBot
            ? {
                onRequestChanges: () =>
                  mentionBot({ botId: BotIdSchema.parse(ownBot.id), name: ownBot.name })
              }
            : {})
        }}
      />
    </div>
  )
}
