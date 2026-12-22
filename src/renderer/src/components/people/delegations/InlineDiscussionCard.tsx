// One bot-to-bot discussion in the main chat: two lines while folded, updated in place, and its turns
// opened read only underneath. The turns appear nowhere else.
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import {
  discussionAwaitsApprovalBy,
  type DiscussionView
} from '../../../../../shared/conversations/discussion'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import { CHAT_MESSAGE_AVATAR_SLOT_CLASS, CHAT_MESSAGE_ROW_CLASS } from '../ContactChatMessageRow'
import { DiscussionPairAvatar } from './DiscussionPairAvatar'
import { DiscussionStepLine } from './DiscussionStepLine'
import { DiscussionTurnList, type DiscussionTurnsView } from './DiscussionTurnList'
import {
  discussionResultText,
  discussionStatusText,
  type DiscussionActor,
  type DiscussionPair
} from './discussion-status'
import type { DiscussionActions } from './use-discussion-controls'

export type InlineDiscussionCardProps = {
  delegation: DelegationView
  discussion: DiscussionView
  viewerAccountId: AccountId
  /** A group's owner or admin who owns neither bot may only pause. */
  viewerIsGroupAdmin?: boolean
  sender: DelegationParticipantDisplay
  receiver: DelegationParticipantDisplay
  pair: DiscussionPair
  actor?: DiscussionActor
  botStepLabel?: string | null
  botStartedAt?: number | null
  botOffline?: boolean
  busy?: boolean
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  turns: DiscussionTurnsView
  actions: DiscussionActions
}

export function InlineDiscussionCard({
  delegation,
  discussion,
  viewerAccountId,
  viewerIsGroupAdmin = false,
  sender,
  receiver,
  pair,
  actor = null,
  botStepLabel = null,
  botStartedAt = null,
  botOffline = false,
  busy = false,
  expanded,
  onExpandedChange,
  turns,
  actions
}: InlineDiscussionCardProps): React.JSX.Element {
  const t = useTranslate()
  const turnsId = useId()
  const status = discussionStatusText({ delegation, discussion, pair, viewerAccountId, actor, t })
  const result = discussionResultText(delegation, discussion)
  const topic = discussion.topic.trim() || delegation.subject
  const toggleLabel = expanded
    ? t('people.discussion.hideTurns', 'Hide turns')
    : t('people.discussion.showTurns', 'Show turns')
  return (
    <div
      role="group"
      aria-label={t('people.discussion.cardLabel', 'Discussion: {{topic}}', { topic })}
      data-inline-discussion={delegation.id}
      data-discussion-phase={discussion.phase}
      // The bar hangs in the margin, so the picture and text keep a message's own columns.
      className="relative flex w-full flex-col py-0.5 before:absolute before:inset-y-1 before:-left-3 before:w-0.5 before:rounded-full before:bg-muted-foreground/30"
    >
      <div className={cn(CHAT_MESSAGE_ROW_CLASS, 'min-w-0')}>
        <div className={CHAT_MESSAGE_AVATAR_SLOT_CLASS}>
          <DiscussionPairAvatar sender={sender} receiver={receiver} />
        </div>
        <div className="min-w-0 flex-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="truncate text-sm leading-5 font-medium text-chat-foreground">
                {topic}
              </div>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-sm">
              {topic}
            </TooltipContent>
          </Tooltip>
          <div className="flex min-h-5 min-w-0 items-center gap-1.5 text-xs text-chat-foreground-faint">
            <span
              key={status}
              className="min-w-0 truncate duration-150 animate-in fade-in motion-reduce:animate-none"
              data-discussion-status=""
            >
              {status}
            </span>
            {discussion.phase === 'active' ? (
              <DiscussionStepLine
                label={botStepLabel}
                startedAt={botStartedAt}
                offline={botOffline}
              />
            ) : null}
          </div>
          <span className="sr-only" aria-live="polite">
            {status}
          </span>
        </div>
        <DiscussionActionRow
          delegation={delegation}
          discussion={discussion}
          viewerAccountId={viewerAccountId}
          viewerIsGroupAdmin={viewerIsGroupAdmin}
          busy={busy}
          actions={actions}
        />
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={toggleLabel}
          aria-expanded={expanded}
          aria-controls={expanded ? turnsId : undefined}
          onClick={() => onExpandedChange(!expanded)}
        >
          <ChevronRight
            aria-hidden
            className={cn(
              'size-3.5 transition-transform duration-150 motion-reduce:transition-none',
              expanded && 'rotate-90'
            )}
          />
        </Button>
      </div>
      {/* Under the title: the picture's width and the gap beside it. */}
      <div className="pl-8.5">
        {!result ? null : !discussion.outcomeMessageId ? (
          <DiscussionResult key={result} text={result} />
        ) : expanded ? null : (
          // The bot's reply in the chat says it in full.
          <p
            data-discussion-result=""
            className="m-0 truncate pt-0.5 text-sm leading-relaxed text-chat-foreground"
          >
            {result}
          </p>
        )}
        {expanded ? (
          <DiscussionTurnList
            id={turnsId}
            view={turns}
            participantOf={(botId) => (botId === sender.id ? sender : receiver)}
          />
        ) : null}
      </div>
    </div>
  )
}

function DiscussionResult({ text }: { text: string }): React.JSX.Element {
  const t = useTranslate()
  const [whole, setWhole] = useState(false)
  const [cut, setCut] = useState(false)
  const body = useRef<HTMLParagraphElement | null>(null)
  // Measured, and again when the pane changes width: Show more only when three lines hide something.
  useLayoutEffect(() => {
    const node = body.current
    if (!node || whole) {
      return
    }
    const measure = (): void => setCut(node.scrollHeight > node.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text, whole])
  return (
    <div className="flex flex-col items-start gap-0.5 pt-0.5">
      <p
        ref={body}
        data-discussion-result=""
        className={cn(
          'm-0 text-sm leading-relaxed break-words whitespace-pre-wrap text-chat-foreground',
          !whole && 'line-clamp-3'
        )}
      >
        {text}
      </p>
      {cut || whole ? (
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          aria-expanded={whole}
          onClick={() => setWhole(!whole)}
        >
          {whole
            ? t('people.discussion.showLess', 'Show less')
            : t('people.discussion.showMore', 'Show more')}
        </Button>
      ) : null}
    </div>
  )
}

function DiscussionActionRow({
  delegation,
  discussion,
  viewerAccountId,
  viewerIsGroupAdmin,
  busy,
  actions
}: {
  delegation: DelegationView
  discussion: DiscussionView
  viewerAccountId: AccountId
  viewerIsGroupAdmin: boolean
  busy: boolean
  actions: DiscussionActions
}): React.JSX.Element | null {
  const t = useTranslate()
  const ownsOne =
    viewerAccountId === delegation.fromAccountId || viewerAccountId === delegation.toAccountId
  const waiting = discussion.turnCount === 0 && delegation.state === 'requested'
  const active = discussion.phase === 'active'
  const button = (label: string, onClick: () => void): React.JSX.Element => (
    <Button type="button" variant="ghost-muted" size="xs" disabled={busy} onClick={onClick}>
      {label}
    </Button>
  )
  if (discussion.phase === 'closed' || !(ownsOne || (viewerIsGroupAdmin && active))) {
    return null
  }
  return (
    <div data-discussion-actions="" className="flex shrink-0 items-center gap-0.5">
      {active && waiting && ownsOne
        ? button(t('people.discussion.stop', 'Stop'), actions.onEnd)
        : null}
      {/* After its last turn a discussion only waits to be closed. */}
      {active && !(waiting && ownsOne) && discussion.nextSpeakerBotId
        ? button(t('people.discussion.pause', 'Pause'), actions.onPause)
        : null}
      {discussion.pauseReason === 'approval' ? (
        <>
          {discussionAwaitsApprovalBy(discussion, viewerAccountId)
            ? button(t('people.discussion.approve', 'Approve'), actions.onApprove)
            : null}
          {actions.onRequestChanges
            ? button(
                t('people.discussion.requestChanges', 'Request changes'),
                actions.onRequestChanges
              )
            : null}
          {button(t('people.discussion.decline', 'Decline'), actions.onEnd)}
        </>
      ) : !active ? (
        <>
          {button(t('people.discussion.continue', 'Continue'), actions.onContinue)}
          {button(t('people.discussion.end', 'End'), actions.onEnd)}
        </>
      ) : null}
    </div>
  )
}
