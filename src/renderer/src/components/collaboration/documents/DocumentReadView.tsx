import { useState } from 'react'
import CommentMarkdown, {
  type CommentMarkdownExtension
} from '@/components/comment-markdown/CommentMarkdown'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { DocumentRevisionPreview } from './DocumentHistory'
import type { DocumentReplica } from './document-replica'
import type { DocumentReviewContext } from './document-review'
import { useDocumentMarkdown } from './use-document-markdown'

/** Images stay as their text, so opening a doc never calls an address someone else wrote. */
const previewExtension: CommentMarkdownExtension = {
  remarkPlugins: [],
  sanitizeAttributes: {},
  components: { img: ({ alt }) => <span>{alt}</span> }
}

export function DocumentRevisionView({
  revision,
  review,
  canRestore,
  onClose,
  onRestored
}: {
  revision: DocumentRevisionPreview
  review: DocumentReviewContext
  canRestore: boolean
  onClose: () => void
  onRestored: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const restore = async (): Promise<void> => {
    setBusy(true)
    const result = await review.api.restore(
      {
        ...review.target,
        revisionId: revision.revisionId,
        operationId: createNonSecureContextUuid(),
        expectedSequence: revision.reviewedSequence
      },
      review.account
    )
    setBusy(false)
    setFailed(!result.ok)
    if (result.ok) {
      onRestored()
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-document-revision={revision.revisionId}>
      <div className="flex flex-wrap items-center gap-1 px-4 pt-2">
        <span className="me-2 min-w-0 truncate font-medium">{revision.name}</span>
        {canRestore ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void restore()}
          >
            {t('collaboration.documents.restoreVersion', 'Restore this version')}
          </Button>
        ) : null}
        <Button type="button" size="xs" variant="ghost" onClick={onClose}>
          {t('collaboration.documents.closeVersion', 'Back to current')}
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="px-4 pt-1 text-settings-caption text-destructive">
          {t(
            'collaboration.documents.restoreConflict',
            'The doc changed while you were reading. Go back to the current text, then try again.'
          )}
        </p>
      ) : null}
      <MarkdownPage content={revision.markdown} />
    </div>
  )
}

export function DocumentPreview({
  text
}: {
  text: DocumentReplica['markdown']
}): React.JSX.Element {
  return <MarkdownPage content={useDocumentMarkdown(text)} />
}

function MarkdownPage({ content }: { content: string }): React.JSX.Element {
  return (
    <div className="h-full min-h-0 flex-1 overflow-auto px-6 py-5 scrollbar-sleek">
      <CommentMarkdown
        variant="document"
        content={content}
        renderMermaid={false}
        extension={previewExtension}
      />
    </div>
  )
}
