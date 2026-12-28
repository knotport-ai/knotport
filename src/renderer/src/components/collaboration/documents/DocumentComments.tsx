import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { LoadArea } from '@/components/ui/LoadArea'
import { OverflowTooltip } from '@/components/ui/overflow-tooltip'
import { Skeleton } from '@/components/ui/skeleton'
import { isTextCutOff } from '@/components/ui/text-overflow'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { CollaborationDocumentAnchor } from '../../../../../shared/conversations/collaboration-document-wire'
import { documentPeerColorClass } from './document-peer-color'
import type { DocumentReplica } from './document-replica'
import { documentReviewTime } from './document-review'
import { resolveDocumentAnchor } from './document-yjs'
import type { DocumentCommentsState } from './use-document-comments'
import { useDocumentMarkdown } from './use-document-markdown'

/**
 * A refused post, said in the two lines beside Comment. Two caption lines are a little taller than the
 * button; the margins let them use the gaps above and below the row instead of growing it. A longer
 * sentence stops at the second line: the status still holds every word, and the keyboard can then
 * reach it to open the tooltip that shows all of it.
 */
function RefusedPostStatus({ children }: { children: string }): React.JSX.Element {
  // Held outside the tooltip, which mounts the line again as it arms: the new line can take the focus back.
  const [cutOff, setCutOff] = useState(false)
  const [line, setLine] = useState<HTMLParagraphElement | null>(null)
  // Each line the tooltip mounts, and each new sentence, is watched afresh; the watch answers at once.
  useEffect(() => {
    if (!line || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const observer = new ResizeObserver(() => setCutOff(isTextCutOff(line)))
    observer.observe(line)
    return () => observer.disconnect()
  }, [line, children])
  return (
    <OverflowTooltip content={children} side="top">
      <p
        ref={setLine}
        role="status"
        tabIndex={cutOff ? 0 : undefined}
        className="-my-1 line-clamp-2 min-w-0 flex-1 self-center rounded-sm text-settings-caption break-words text-destructive outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {children}
      </p>
    </OverflowTooltip>
  )
}

export function DocumentComments({
  comments,
  canComment,
  anchor,
  text,
  reveal
}: {
  comments: DocumentCommentsState
  canComment: boolean
  anchor?: CollaborationDocumentAnchor
  text: DocumentReplica['markdown']
  reveal: (anchor: CollaborationDocumentAnchor) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [body, setBody] = useState('')
  const [posting, setPosting] = useState(false)
  const markdown = useDocumentMarkdown(text)
  /** The text under an anchor now, or null once it was removed. */
  const quote = (at: CollaborationDocumentAnchor): string | null => {
    const offsets = resolveDocumentAnchor(text, at)
    return offsets ? markdown.slice(...offsets) || null : null
  }
  const target = anchor ? quote(anchor) : null
  const postFailed = t(
    'emptyState.documents.commentPostFailed',
    'Couldn’t post comment. Try again.'
  )

  const post = async (): Promise<void> => {
    setPosting(true)
    const posted = await comments.post(body, target ? anchor : undefined)
    setPosting(false)
    if (posted) {
      setBody('')
    }
  }

  return (
    <div className="flex min-h-0 flex-col gap-4 p-3">
      {canComment ? (
        <form
          className="grid gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            void post()
          }}
        >
          <Textarea
            aria-label={t('collaboration.documents.comment', 'Comment')}
            placeholder={
              target
                ? t('collaboration.documents.commentOn', 'Comment on “{{quote}}”', {
                    quote: target.split('\n')[0]
                  })
                : t('collaboration.documents.commentGeneral', 'Comment on the doc')
            }
            value={body}
            onChange={(event) => {
              setBody(event.target.value)
              if (comments.postFailed) {
                comments.clearPostError()
              }
            }}
            maxLength={4000}
            className="min-h-16 resize-none"
          />
          {/* A refused post is said beside Comment, in the row Comment already takes, so nothing moves. */}
          <div className="flex min-w-0 items-start justify-end gap-2">
            {comments.postFailed ? <RefusedPostStatus>{postFailed}</RefusedPostStatus> : null}
            <Button
              type="submit"
              size="xs"
              variant="ghost"
              className="justify-self-end"
              disabled={posting || !body.trim()}
            >
              {t('collaboration.documents.postComment', 'Comment')}
            </Button>
          </div>
        </form>
      ) : null}
      <LoadArea
        status={
          !comments.loaded && !comments.failed
            ? 'loading'
            : comments.failed && comments.items.length === 0
              ? 'failed'
              : 'ready'
        }
        loadingLabel={t('emptyState.documents.loadingComments', 'Loading comments')}
        skeleton={
          <div className="flex flex-col gap-3 py-1">
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-full" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3 w-4/5" />
            </div>
          </div>
        }
        failed={
          <EmptyState
            size="row"
            kind="failed"
            title={t('emptyState.documents.commentsLoadFailed', 'Couldn’t load comments')}
            primaryAction={{
              label: t('emptyState.retry', 'Try again'),
              retry: true,
              onClick: () => void comments.retry()
            }}
          />
        }
        // Hidden while it holds nothing, so the first comment takes its place instead of a gap above it.
        className="empty:hidden"
      >
        {comments.failed ? (
          <EmptyState
            size="row"
            kind="failed"
            title={t('emptyState.documents.commentsLoadFailed', 'Couldn’t load comments')}
            primaryAction={{
              label: t('emptyState.retry', 'Try again'),
              retry: true,
              onClick: () => void comments.retry()
            }}
          />
        ) : null}
        {comments.loaded && !comments.failed && comments.items.length === 0 ? (
          <EmptyState
            size="row"
            kind="first-use"
            title={t('emptyState.documents.noComments', 'No comments yet')}
          />
        ) : null}
      </LoadArea>
      <ul className="flex flex-col gap-4">
        {comments.items.map((comment) => {
          const quoted = comment.anchor ? quote(comment.anchor) : null
          return (
            <li
              key={comment.commentId}
              data-document-comment={comment.commentId}
              className={cn(
                'flex flex-col gap-1',
                comment.anchor &&
                  `document-strip ps-2.5 ${documentPeerColorClass(comment.authorAccountId ?? '')}`
              )}
            >
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="truncate text-settings-body font-medium">
                  {comment.authorDisplayName ??
                    t('collaboration.documents.deletedAuthor', 'Deleted account')}
                </span>
                <time
                  className="shrink-0 text-settings-caption text-muted-foreground"
                  dateTime={comment.createdAt}
                >
                  {documentReviewTime(comment.createdAt)}
                </time>
              </div>
              {quoted ? (
                <button
                  type="button"
                  aria-label={t('collaboration.documents.jumpToComment', 'Show “{{quote}}”', {
                    quote: quoted
                  })}
                  className="truncate rounded-sm text-start text-settings-detail text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  onClick={() => comment.anchor && reveal(comment.anchor)}
                >
                  “{quoted.split('\n')[0]}”
                </button>
              ) : comment.anchor ? (
                <span className="text-settings-detail text-muted-foreground">
                  {t(
                    'collaboration.documents.commentedTextGone',
                    'The commented text was removed.'
                  )}
                </span>
              ) : null}
              <p className="text-settings-body break-words whitespace-pre-wrap">{comment.body}</p>
            </li>
          )
        })}
      </ul>
      {comments.hasMore ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="self-start"
          onClick={() => void comments.loadMore()}
        >
          {t('collaboration.documents.loadMore', 'Load more')}
        </Button>
      ) : null}
    </div>
  )
}
