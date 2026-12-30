// An opened discussion of revision 2 in the chat's side panel: one record of where it stands, what it
// asks, the exact draft with its signatures, every round, and who did what.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatBotItemNumber } from '../../../../../shared/bots/bot-items'
import type { DiscussionView } from '../../../../../shared/conversations/discussion'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { BotItemCommentBox } from '../../bots/items/BotItemCommentBox'
import type { BotItemPaneSlots } from '../../bots/items/BotItemPane'
import { BotItemStatusGlyph } from '../../bots/items/BotItemStatusGlyph'
import { BotItemNavRow } from '../../bots/items/BotItemStepper'
import { BOT_ITEM_GUTTER } from '../../bots/items/bot-item-gutter'
import {
  discussionHeading,
  discussionPairOf,
  discussionRoundText,
  discussionStatusText
} from '../../people/delegations/discussion-status'
import { bot, delegationFrom, delegationTo, person } from '../delegation-item-chain-step'
import { delegationItemStatus } from '../delegation-panel-fusion'
import type { DelegationItemPaneProps } from '../DelegationItemPane'
import type { DelegationParticipantDisplay } from '../InlineDelegationBlock'
import { DelegationParticipantAvatar } from '../InlineDelegationSlots'
import { useDelegationItemComment } from '../use-delegation-item-comment'
import { discussionActivity } from './discussion-activity'
import { discussionControlName, moreDiscussionControls } from './discussion-control-names'
import { DiscussionActivity } from './DiscussionActivity'
import { DiscussionDraft, DiscussionMoreMenu } from './DiscussionDraft'
import { DiscussionQuestions } from './DiscussionQuestions'
import { DiscussionRounds } from './DiscussionRounds'
import { DiscussionSignoffMenu } from './DiscussionSignoffMenu'
import { useDiscussionDecisions } from './use-discussion-decisions'
import { useDiscussionTimeline } from './use-discussion-timeline'

export function DiscussionItemBody({
  delegation,
  discussion,
  number,
  viewerAccountId,
  kind,
  participantOf,
  canMention,
  actions,
  slots
}: Omit<DelegationItemPaneProps, 'walk' | 'onBack' | 'busy'> & {
  discussion: DiscussionView
  slots: BotItemPaneSlots
}): React.JSX.Element {
  const t = useTranslate()
  const { timeline, remarks, failed, refresh } = useDiscussionTimeline(delegation)
  const decisions = useDiscussionDecisions(delegation, refresh)
  const from = participantOf(delegationFrom(delegation))
  const to = participantOf(delegationTo(delegation))
  const personName = (accountId: string): string => participantOf(person(accountId))?.name ?? ''
  const pair = discussionPairOf(delegation, {
    bot: (botId) => participantOf(bot(botId))?.name ?? '',
    person: personName
  })
  const title = discussion.topic.trim() || delegation.subject
  const status = delegationItemStatus(delegation, viewerAccountId)

  const { comment, nav, onShown } = slots
  useLayoutEffect(() => {
    onShown({ uid: delegation.id, title })
  }, [delegation.id, onShown, title])
  const viewer = timeline?.viewer ?? null
  const allowed = viewer?.actions ?? []
  const draft = timeline?.finalDraft ?? null
  const deciding = draft?.status === 'pending_signoff' && allowed.includes('approve')
  // The pressed button goes away with what it decided; the keys still belong to the item.
  const root = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (document.activeElement === document.body) {
      root.current?.focus({ preventScroll: true })
    }
  }, [discussion.version])

  const say = useDelegationItemComment({
    delegation,
    number,
    kind,
    askKind: null,
    viewerAccountId,
    participantOf,
    canMention,
    actions
  })
  // After taking over, the viewer writes their side's turns in the same box.
  const myTurn = discussion.awaitingPersonAccountId === viewerAccountId
  const sendText = (text: string, asTurn: boolean): null => {
    const sent = asTurn ? decisions.writeTurn(text) : say?.comment(text)
    void sent?.then((arrived) => {
      if (!arrived && root.current) {
        comment.current?.answer(text)
      }
    })
    return null
  }

  // Who ended it, which only the ledger says.
  const last = timeline?.events.findLast(({ kind: event }) =>
    ['paused', 'declined', 'closed'].includes(event)
  )
  const actorId = AccountIdSchema.safeParse(last?.actorAccountId)
  const line = discussionStatusText({
    delegation,
    discussion,
    pair,
    viewerAccountId,
    actor:
      last && last.actorKind !== 'system' && actorId.success
        ? { accountId: actorId.data, name: personName(actorId.data) }
        : null,
    t
  })
  const people = [delegation.fromAccountId, delegation.toAccountId].map((accountId) =>
    participantOf(person(accountId))
  )
  const participants = [from, to, ...people].filter(
    (entry): entry is DelegationParticipantDisplay => entry !== null
  )
  const peerSide = viewerAccountId === delegation.fromAccountId ? pair.invitee : pair.initiator
  // An open question holds everything up, so it comes first; an answered one only backs the draft.
  const asking = timeline?.questions.some(({ open }) => open) === true
  const questions = timeline ? (
    <DiscussionQuestions
      questions={timeline.questions}
      forViewer={viewer?.questionsForYou ?? []}
      canAnswer={allowed.includes('answer_question')}
      viewerAccountId={viewerAccountId}
      peerBotName={(botId) => (botId === pair.initiator.botId ? pair.invitee : pair.initiator).name}
      participantOf={participantOf}
      busy={decisions.busy}
      onAnswer={decisions.answer}
    />
  ) : null
  // The one step that moves it on has a button; the rest wait in the menu.
  // While a question waits, answering it is that step, and Continue only goes on without the answer.
  const forward = (['hand_back', 'continue'] as const).filter(
    (action) =>
      allowed.includes(action) && !(action === 'continue' && discussion.pauseReason === 'question')
  )
  const more = moreDiscussionControls(allowed, forward)

  return (
    <div
      ref={root}
      tabIndex={-1}
      data-delegation-item={delegation.id}
      data-discussion-timeline=""
      className="relative flex min-h-0 flex-1 flex-col outline-none [container-type:size]"
    >
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* What needs the viewer is at the top, so the pane opens there and never follows the end. */}
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto scroll-stable [overflow-anchor:none]">
          <div className="sticky top-0 z-10 bg-[var(--bot-item-surface,var(--sidebar))] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-[var(--bot-item-surface,var(--sidebar))] after:to-transparent">
            <div className={cn('flex flex-col gap-1 pt-0.5 pb-2.5', BOT_ITEM_GUTTER)}>
              <h2
                title={title}
                className="line-clamp-2 break-words text-sm font-semibold leading-[19px] text-foreground"
              >
                <span className="font-normal tabular-nums text-muted-foreground">
                  {formatBotItemNumber(number)}
                </span>{' '}
                {title}
              </h2>
              <p className="m-0 text-xs text-muted-foreground">
                {discussionHeading(pair, viewerAccountId, t)}
              </p>
              <div className="flex min-h-6 min-w-0 items-center gap-1.5 text-xs text-foreground">
                <BotItemStatusGlyph status={status} />
                <span className="min-w-0 flex-1 truncate" title={line} data-discussion-status="">
                  {line}
                </span>
                {forward.map((action) => (
                  <Button
                    key={action}
                    type="button"
                    variant="secondary-pill"
                    size="composer-pill"
                    data-discussion-control={action}
                    disabled={decisions.busy}
                    onClick={() => void decisions.control(action)}
                  >
                    {discussionControlName(action, t)}
                  </Button>
                ))}
                {/* While the viewer decides on the draft, the menu stands with those buttons. */}
                {deciding ? null : (
                  <DiscussionMoreMenu
                    controls={more}
                    busy={decisions.busy}
                    onPick={decisions.control}
                  />
                )}
              </div>
            </div>
          </div>
          <div className={cn('flex flex-col', BOT_ITEM_GUTTER)}>
            <dl className="grid grid-cols-[76px_minmax(0,1fr)] items-start gap-x-2 gap-y-1 py-3 text-xs">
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
              {viewer?.signoff && viewer.sideBotId ? (
                <>
                  <dt className="leading-6 text-muted-foreground">
                    {t('people.discussion.signoff.row', 'Sign-off')}
                  </dt>
                  <dd className="min-w-0">
                    <DiscussionSignoffMenu
                      delegation={delegation}
                      signoff={viewer.signoff}
                      ownBotId={viewer.sideBotId}
                      peer={{ accountId: peerSide.ownerAccountId, name: peerSide.ownerName }}
                      onChanged={refresh}
                    />
                  </dd>
                </>
              ) : null}
            </dl>
            {timeline ? (
              <>
                {asking ? questions : null}
                {draft ? (
                  <DiscussionDraft
                    key={draft.sha256}
                    draft={draft}
                    approval={discussion.approval}
                    actions={allowed}
                    nameOf={personName}
                    decisions={decisions}
                  />
                ) : null}
                {asking ? null : questions}
                <DiscussionRounds
                  rounds={timeline.rounds}
                  roundText={
                    discussion.phase === 'closed' ? null : discussionRoundText(discussion, t)
                  }
                  draft={draft}
                  participantOf={participantOf}
                />
                <DiscussionActivity
                  entries={discussionActivity(timeline.events, remarks, {
                    nameOf: (actor) => participantOf(actor)?.name ?? '',
                    t
                  })}
                  pair={from && to ? { sender: from, receiver: to } : null}
                  participantOf={participantOf}
                />
              </>
            ) : null}
            {failed ? (
              <div className="flex items-center gap-1.5 py-2 text-xs text-muted-foreground">
                {t('conversations.item.loadFailed', "Couldn't load all of the activity.")}
                <Button type="button" variant="ghost-muted" size="xs" onClick={refresh}>
                  {t('people.discussion.retry', 'Try again')}
                </Button>
              </div>
            ) : timeline ? null : (
              <p className="py-2 text-xs text-muted-foreground">
                {t('conversations.item.loading', 'Loading activity…')}
              </p>
            )}
          </div>
        </div>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-4 bg-linear-to-b from-transparent to-[var(--bot-item-surface,var(--sidebar))]"
        />
      </div>
      {say || myTurn ? (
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
            myTurn
              ? {
                  id: `turn:${discussion.turnCount}`,
                  eventId: delegation.id,
                  line: t('conversations.item.ask.turn', 'Your turn to write'),
                  replies: false
                }
              : null
          }
          onSend={(text, _paths, answering) => sendText(text, myTurn && answering !== null)}
        />
      ) : nav ? (
        <BotItemNavRow nav={nav} />
      ) : null}
    </div>
  )
}
