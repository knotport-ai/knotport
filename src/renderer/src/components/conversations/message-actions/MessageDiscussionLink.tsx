import { ChevronRight, MessagesSquare } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import { extractMessageThreadId } from './message-quote-model'

export type AnchoredDiscussionInfo = {
  thread: ConversationThread
  replyCount: number
}

/**
 * Indexes anchored discussion threads by their original message ID along with reply counts
 * derived from thread-scoped messages in the same conversation.
 */
export function buildAnchoredDiscussionsByMessageId(
  threads: readonly ConversationThread[],
  messages: readonly { metadata?: Record<string, unknown> | null; threadId?: string | null }[] = []
): ReadonlyMap<string, AnchoredDiscussionInfo> {
  if (threads.length === 0) {
    return new Map()
  }
  const replyCounts = new Map<string, number>()
  for (const msg of messages) {
    const threadId = msg.threadId?.trim() || extractMessageThreadId(msg.metadata)
    if (threadId) {
      replyCounts.set(threadId, (replyCounts.get(threadId) ?? 0) + 1)
    }
  }
  const byAnchor = new Map<string, AnchoredDiscussionInfo>()
  for (const thread of threads) {
    if (!thread.anchorMessageId) {
      continue
    }
    const existing = byAnchor.get(thread.anchorMessageId)
    const count = replyCounts.get(thread.id) ?? 0
    if (!existing || thread.updatedAt >= existing.thread.updatedAt) {
      byAnchor.set(thread.anchorMessageId, {
        thread,
        replyCount: existing ? existing.replyCount + count : count
      })
    } else {
      byAnchor.set(thread.anchorMessageId, {
        thread: existing.thread,
        replyCount: existing.replyCount + count
      })
    }
  }
  return byAnchor
}

/** Quiet Slack/Kordi-style inline discussion chip rendered underneath an anchored message. */
export function MessageDiscussionLink({
  discussion,
  align = 'left',
  onOpenDiscussion
}: {
  discussion: AnchoredDiscussionInfo
  align?: 'left' | 'right'
  onOpenDiscussion: (threadId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { thread, replyCount } = discussion
  const label =
    replyCount === 0
      ? t('conversations.thread.openDiscussionLink', 'Open discussion')
      : replyCount === 1
        ? t('conversations.thread.oneReplyViewThread', '1 reply · View thread')
        : t('conversations.thread.manyRepliesViewThread', '{{count}} replies · View thread', {
            count: replyCount
          })

  return (
    <button
      type="button"
      data-message-discussion-link={thread.id}
      data-message-discussion-anchor={thread.anchorMessageId ?? undefined}
      data-discussion-reply-count={String(replyCount)}
      onClick={(event) => {
        event.stopPropagation()
        onOpenDiscussion(thread.id)
      }}
      className={cn(
        'group/thread-link mt-1 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] leading-4 font-medium text-callout-note/90 transition-colors hover:bg-callout-note/10 hover:text-callout-note focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        align === 'right' ? 'self-end' : 'self-start'
      )}
    >
      <MessagesSquare className="size-3 shrink-0 opacity-85" aria-hidden />
      <span className="truncate">{label}</span>
      <ChevronRight
        className="size-3 shrink-0 opacity-65 transition-transform group-hover/thread-link:translate-x-0.5"
        aria-hidden
      />
    </button>
  )
}
