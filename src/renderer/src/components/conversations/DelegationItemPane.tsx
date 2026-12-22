// One delegation or discussion opened from the panel, laid out as an opened bot item: number, title and
// status at the top, who takes part, then everything that led to where it stands.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BotIdSchema } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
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
import { delegationFrom, delegationTo, type ChainActor } from './delegation-item-chain-step'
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
              {line ? (
                <span title={line} className="min-w-0 truncate" data-discussion-status="">
                  {line}
                </span>
              ) : null}
              <NativeChatMessageTimestamp
                timestamp={Date.parse(delegation.createdAt)}
                className="ml-auto shrink-0 text-2xs text-muted-foreground"
              />
            </div>
            <DelegationItemControls
              delegation={delegation}
              viewerAccountId={viewerAccountId}
              viewerName={nameOf({ kind: 'person', accountId: viewerAccountId })}
              participantOf={participantOf}
              busy={busy}
              actions={actions}
            />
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
                {steps.map((step) => {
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

/** What the viewer can do now, or nothing where it is not theirs to move. */
function DelegationItemControls({
  delegation,
  viewerAccountId,
  viewerName,
  participantOf,
  busy,
  actions
}: Pick<
  DelegationItemPaneProps,
  'delegation' | 'viewerAccountId' | 'participantOf' | 'busy' | 'actions'
> & { viewerName: string }): React.JSX.Element | null {
  const t = useTranslate()
  const controls = useDiscussionControls(delegation, viewerName)
  const mentionBot = useComposerBotMention(delegation.conversationId)
  const [answer, setAnswer] = useState('')
  const { discussion, fromAccountId, toAccountId, fromBotId, toBotId, state } = delegation

  if (discussion) {
    const ownBotId =
      viewerAccountId === fromAccountId
        ? fromBotId
        : viewerAccountId === toAccountId
          ? toBotId
          : null
    const ownBot = ownBotId ? participantOf({ kind: 'bot', botId: ownBotId }) : null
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
  if (state === 'requested' && delegation.toKind === 'person' && toAccountId === viewerAccountId) {
    return (
      <div className="-ml-1.5 flex items-center gap-0.5">
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          disabled={busy}
          onClick={() => void actions.onAccept?.(delegation)}
        >
          {t('conversations.delegation.accept', 'Accept')}
        </Button>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          disabled={busy}
          onClick={() => void actions.onDecline?.(delegation)}
        >
          {t('conversations.delegation.decline', 'Decline')}
        </Button>
      </div>
    )
  }
  if (state === 'asked_back' && fromAccountId === viewerAccountId) {
    return (
      <form
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault()
          void actions.onAnswer?.(delegation, answer.trim())
        }}
      >
        <Input
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          placeholder={t('conversations.delegation.answerPlaceholder', 'Reply to continue…')}
          disabled={busy}
          className="h-7 flex-1"
        />
        <Button type="submit" variant="ghost-muted" size="xs" disabled={busy || !answer.trim()}>
          {t('conversations.delegation.replyButton', 'Reply')}
        </Button>
      </form>
    )
  }
  return null
}
