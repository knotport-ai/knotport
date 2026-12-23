import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { openSharedBrowserFilePreview } from '@/components/browser-pane/file-popup/browser-file-preview'
import { FileText, Loader2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  chatCopyFileAttribute,
  sharedCopyFile
} from '@/lib/clipboard/attachments/chat-attachment-copy'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'
import {
  chatDocumentAttachments,
  type ChatDocumentAttachment
} from '../../../../../shared/conversations/chat-document-attachments'
import { ChatAttachmentTypeIcon } from '../../native-chat/files/ChatAttachmentTypeIcon'
import type { ChatDocuments } from './use-chat-documents'

/** Staged file chips in every people composer: three whole rows, then it scrolls. */
export const STAGED_DOCUMENTS_CLASS =
  'scrollbar-sleek scrollbar-sleek-persistent mb-1.5 flex max-h-[92px] flex-wrap items-center gap-1.5 overflow-y-auto pt-0.5 pr-1 pl-0.5'

export function AddChatDocumentButton({
  documents
}: {
  documents?: ChatDocuments
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!documents?.available) {
    return null
  }
  const label = t('collaboration.files.attach', 'Attach file')
  return (
    <Button
      type="button"
      variant="composer-icon"
      size="composer-icon"
      disabled={documents.busy}
      aria-label={label}
      title={label}
      onClick={() => void documents.select()}
    >
      <FileText className="size-3.5" aria-hidden />
    </Button>
  )
}

export function StagedFileChip({
  name,
  disabled,
  onRemove,
  removeLabel
}: {
  name: string
  disabled?: boolean
  onRemove: () => void
  removeLabel: string
}): React.JSX.Element {
  return (
    <li
      data-staged-chat-document={name}
      title={name}
      className="group/file inline-flex max-w-[260px] items-center gap-1.5 rounded-lg bg-surface-inner py-1 pr-1 pl-2 text-xs text-chat-foreground-strong"
    >
      <ChatAttachmentTypeIcon name={name} className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{name}</span>
      <button
        type="button"
        disabled={disabled}
        aria-label={removeLabel}
        onClick={onRemove}
        className="flex size-4.5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
      >
        <X className="size-3" aria-hidden />
      </button>
    </li>
  )
}

export function StagedChatDocuments({
  documents
}: {
  documents?: ChatDocuments
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!documents?.files.length) {
    return null
  }
  return (
    <ul data-staged-chat-documents="" className={STAGED_DOCUMENTS_CLASS} aria-busy={documents.busy}>
      {documents.files.map(({ selection }) => (
        <StagedFileChip
          key={selection.selectionHandle}
          name={selection.name}
          disabled={documents.busy}
          removeLabel={t('collaboration.files.remove', 'Remove {{name}}', {
            name: selection.name
          })}
          onRemove={() => documents.remove(selection.selectionHandle)}
        />
      ))}
    </ul>
  )
}

export function ChatDocumentAttachmentButton({
  spaceId,
  document,
  disabled,
  useStoredFilename
}: {
  spaceId: string
  document: ChatDocumentAttachment
  disabled?: boolean
  useStoredFilename?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const open = async (): Promise<void> => {
    const files = window.api?.collaboration?.files
    if (!files || disabled || busy) {
      return
    }
    const revision = { spaceId, fileId: document.fileId, revisionId: document.revisionId }
    const download = async () => {
      await requireCollaboration(
        files.download({ ...revision, name: useStoredFilename ? undefined : document.name })
      )
    }
    if (isLocalDesktopHost() && files.preview) {
      openSharedBrowserFilePreview(
        document.name,
        async () => (await requireCollaboration(files.preview(revision))).filePath,
        download
      )
      return
    }
    setBusy(true)
    try {
      await download()
    } catch {
      toast.error(t('collaboration.files.downloadFailed', 'Could not open this file.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      type="button"
      variant="secondary"
      size="xs"
      className="max-w-full justify-start gap-1.5"
      data-chat-copy-file={chatCopyFileAttribute(sharedCopyFile(spaceId, document))}
      disabled={disabled || busy || !window.api?.collaboration}
      onClick={() => void open()}
    >
      {busy ? (
        <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
      ) : (
        <ChatAttachmentTypeIcon name={document.name} className="size-3.5 shrink-0" />
      )}
      <span className="truncate">{document.name}</span>
    </Button>
  )
}

export function ChatMessageDocuments({
  message,
  disabled
}: {
  message: MessageView
  disabled: boolean
}): React.JSX.Element {
  return (
    <>
      {chatDocumentAttachments(message.metadata).map((document) => (
        <ChatDocumentAttachmentButton
          key={`${document.fileId}:${document.revisionId}`}
          spaceId={message.conversationId}
          document={document}
          disabled={disabled}
        />
      ))}
      {message.localDocumentNames?.map((name, index) => (
        <span
          key={index}
          className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted/65 px-2 py-1 text-settings-detail"
        >
          <ChatAttachmentTypeIcon name={name} className="size-3.5 shrink-0" />
          <span className="truncate">{name}</span>
        </span>
      ))}
    </>
  )
}
