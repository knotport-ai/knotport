// One discussion in the main chat: what it is about, who takes part and where it stands. The whole card
// opens its timeline in the side panel, which is where it is read, answered and signed.
import { ChevronRight } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatBotItemNumber } from '../../../../../shared/bots/bot-items'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { DiscussionView } from '../../../../../shared/conversations/discussion'
import type { AccountId } from '../../../../../shared/conversations/people'
import { BotItemStatusGlyph } from '../../bots/items/BotItemStatusGlyph'
import { openConversationDelegation } from '../../conversations/conversation-open-target'
import { delegationAskKind } from '../../conversations/delegation-item-ask'
import { delegationItemStatus } from '../../conversations/delegation-panel-fusion'
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import { CHAT_MESSAGE_AVATAR_SLOT_CLASS, CHAT_MESSAGE_ROW_CLASS } from '../ContactChatMessageRow'
import { DiscussionPairAvatar } from './DiscussionPairAvatar'
import { DiscussionStepLine } from './DiscussionStepLine'
import {
  discussionHeading,
  discussionStatusText,
  type DiscussionActor,
  type DiscussionPair
} from './discussion-status'

export function CompactDiscussionCard({
  delegation,
  discussion,
  number,
  viewerAccountId,
  sender,
  receiver,
  pair,
  actor = null,
  botStepLabel = null,
  botStartedAt = null
}: {
  delegation: DelegationView
  discussion: DiscussionView
  /** Its number in the chat's own list of items. */
  number: number
  viewerAccountId: AccountId
  sender: DelegationParticipantDisplay
  receiver: DelegationParticipantDisplay
  pair: DiscussionPair
  actor?: DiscussionActor
  botStepLabel?: string | null
  botStartedAt?: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const topic = discussion.topic.trim() || delegation.subject
  const status = discussionStatusText({ delegation, discussion, pair, viewerAccountId, actor, t })
  const ask = delegationAskKind(delegation, viewerAccountId)
  const step =
    ask === 'approval'
      ? t('people.discussion.card.review', 'Review')
      : ask === 'answer'
        ? t('people.discussion.card.answer', 'Answer')
        : ask === 'turn'
          ? t('people.discussion.card.write', 'Write')
          : ask
            ? t('people.discussion.card.open', 'Open')
            : null
  return (
    <div
      data-inline-discussion={delegation.id}
      data-discussion-phase={discussion.phase}
      className={cn(CHAT_MESSAGE_ROW_CLASS, 'w-full min-w-0')}
    >
      <div className={CHAT_MESSAGE_AVATAR_SLOT_CLASS}>
        <DiscussionPairAvatar sender={sender} receiver={receiver} />
      </div>
      <button
        type="button"
        data-discussion-open=""
        aria-label={t('people.discussion.card.label', 'Open discussion: {{topic}}. {{status}}', {
          topic,
          status
        })}
        onClick={() => openConversationDelegation(delegation)}
        className="group/discussion flex min-w-0 max-w-[560px] flex-1 cursor-pointer items-center gap-3 rounded-2xl bg-foreground/[0.035] px-3.5 py-2.5 text-left outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-foreground/[0.05] dark:hover:bg-foreground/[0.08]"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            title={topic}
            className="truncate text-sm leading-5 font-medium text-chat-foreground"
          >
            <span
              data-discussion-number=""
              className="font-normal tabular-nums text-chat-foreground-faint"
            >
              {formatBotItemNumber(number)}
            </span>{' '}
            {topic}
          </span>
          <span className="truncate text-xs leading-[18px] text-chat-foreground-faint">
            {discussionHeading(pair, viewerAccountId, t)}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-[18px] text-chat-foreground">
            <BotItemStatusGlyph status={delegationItemStatus(delegation, viewerAccountId)} />
            <span title={status} data-discussion-status="" className="min-w-0 truncate">
              {status}
            </span>
            {discussion.phase === 'active' ? (
              <span className="flex min-w-0 text-chat-foreground-faint">
                <DiscussionStepLine label={botStepLabel} startedAt={botStartedAt} offline={false} />
              </span>
            ) : null}
          </span>
        </span>
        {step ? (
          <span
            data-discussion-step-button={ask}
            className={cn(buttonVariants({ variant: 'secondary-pill', size: 'pill' }))}
          >
            {step}
          </span>
        ) : (
          <ChevronRight
            aria-hidden
            className="size-3.5 shrink-0 text-chat-foreground-faint transition-transform group-hover/discussion:translate-x-0.5 motion-reduce:transition-none"
          />
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {status}
      </span>
    </div>
  )
}
