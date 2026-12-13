import {
  stripMarkdownForPlainText,
  type ConversationThread
} from '@/store/slices/ui/conversation-threads'

/** Quiet borderless inline context quote rendered at the top of an anchored discussion transcript. */
export function ThreadAnchorContextQuote({
  thread,
  onJumpToAnchor
}: {
  thread: ConversationThread
  onJumpToAnchor: (anchorMessageId: string) => void
}): React.JSX.Element | null {
  const cleanAnchorSnippet = thread.anchorSnippet
    ? stripMarkdownForPlainText(thread.anchorSnippet).replace(/\s+/g, ' ').trim()
    : null
  if (!thread.anchorMessageId || !cleanAnchorSnippet) {
    return null
  }
  return (
    <div
      data-thread-anchor-quote={thread.id}
      className="mb-4 border-l-2 border-muted-foreground/30 py-0.5 pl-2.5"
    >
      <button
        type="button"
        data-thread-anchor-jump=""
        onClick={() => onJumpToAnchor(thread.anchorMessageId!)}
        className="block max-w-full cursor-pointer truncate rounded-xs text-left text-xs leading-[1.45] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {thread.anchorAuthorName ? (
          <span className="font-medium text-foreground/80">{thread.anchorAuthorName}: </span>
        ) : null}
        {cleanAnchorSnippet}
      </button>
    </div>
  )
}
