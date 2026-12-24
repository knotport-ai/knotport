// Under the one message that gives a discussion's agreed text: what it settled, and the way to its record.
import { Check, ChevronRight } from 'lucide-react'
import * as z from 'zod'
import { useTranslate } from '@/i18n/use-translate'
import { DelegationIdSchema, type MessageView } from '../../../../../shared/conversations/chat-view'
import { lazyZodSchema } from '../../../../../shared/schema/lazy-zod-schema'
import { openConversationDelegation } from '../../conversations/conversation-open-target'

const OutcomeWire = lazyZodSchema(() =>
  z.object({
    id: DelegationIdSchema,
    topic: z.string().default(''),
    status: z.literal('agreed'),
    revision: z.number().int().min(2)
  })
)

export function DiscussionOutcomeLink({
  message
}: {
  message: MessageView
}): React.JSX.Element | null {
  const t = useTranslate()
  const outcome = message.metadata?.discussion_outcome
  const parsed =
    message.senderKind === 'bot' && outcome ? OutcomeWire.safeParse(outcome) : undefined
  if (!parsed?.success) {
    return null
  }
  const { id, topic } = parsed.data
  return (
    <button
      type="button"
      data-discussion-outcome={id}
      title={topic}
      onClick={(event) => {
        event.stopPropagation()
        openConversationDelegation({ id, conversationId: message.conversationId })
      }}
      className="group/outcome mt-1 inline-flex max-w-full cursor-pointer items-center gap-1 self-start rounded-md px-1.5 py-0.5 text-xs leading-4 text-chat-foreground-faint outline-none hover:bg-foreground/[0.04] hover:text-chat-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <Check className="size-3 shrink-0" aria-hidden />
      <span className="truncate">
        {topic
          ? t('people.discussion.outcomeAgreedOn', 'Agreed · {{topic}}', { topic })
          : t('people.discussion.status.agreed', 'Agreed')}
      </span>
      <ChevronRight className="size-3 shrink-0" aria-hidden />
    </button>
  )
}
