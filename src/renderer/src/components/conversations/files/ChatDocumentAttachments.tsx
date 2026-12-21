import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { openSharedBrowserFilePreview } from '@/components/browser-pane/file-popup/browser-file-preview'
import { Download, FileText, Loader2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'
import {
  chatDocumentAttachments,
  type ChatDocumentAttachment
} from '../../../../../shared/conversations/chat-document-attachments'
import type { ChatDocuments } from './use-chat-documents'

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
    <ul className="mb-1 flex flex-wrap gap-1.5" aria-busy={documents.busy}>
      {documents.files.map(({ selection }) => (
        <li
          key={selection.selectionHandle}
          className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted/65 px-2 text-settings-detail"
        >
          <FileText className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{selection.name}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={documents.busy}
            aria-label={t('collaboration.files.remove', 'Remove {{name}}', {
              name: selection.name
            })}
            onClick={() => documents.remove(selection.selectionHandle)}
          >
            <X className="size-3" aria-hidden />
          </Button>
        </li>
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
      className="max-w-full justify-start"
      disabled={disabled || busy || !window.api?.collaboration}
      onClick={() => void open()}
    >
      {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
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
          className="max-w-full truncate rounded-md bg-muted/65 px-2 py-1 text-settings-detail"
        >
          {name}
        </span>
      ))}
    </>
  )
}
