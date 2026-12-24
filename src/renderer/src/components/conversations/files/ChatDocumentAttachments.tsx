import { Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import {
  chatDocumentAttachments,
  type ChatDocumentAttachment
} from '../../../../../shared/conversations/chat-document-attachments'
import type { CollaborationResult } from '../../../../../shared/conversations/collaboration-wire'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import {
  isBrowserPreviewDocument,
  openSharedBrowserFilePreview
} from '@/components/browser-pane/file-popup/browser-file-preview'
import { Copy, Download, Eye } from '@/components/icons/motion-line-icons'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  chatCopyFileAttribute,
  copyChatAttachmentFromMenu,
  sharedCopyFile
} from '@/lib/clipboard/attachments/chat-attachment-copy'
import {
  FileAttachment,
  type FileAttachmentAction,
  type FileAttachmentLayout,
  type FileAttachmentStatus,
  type FileAttachmentTone
} from '../../native-chat/files/FileAttachment'
import { FileAttachmentList, StagedFileList } from '../../native-chat/files/FileAttachmentList'
import { beginChatFileDownload, useChatFileDownloadPercent } from './chat-file-transfers'
import type { ChatDocuments } from './use-chat-documents'

/** For a form that takes files and has no `+` of its own. A composer's `+` attaches files itself. */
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
      <Plus className="size-3.5" aria-hidden />
    </Button>
  )
}

export function StagedFileChip({
  name,
  sizeBytes,
  disabled,
  onRemove,
  removeLabel
}: {
  name: string
  sizeBytes?: number
  disabled?: boolean
  onRemove: () => void
  removeLabel: string
}): React.JSX.Element {
  return (
    <FileAttachment
      layout="composer"
      name={name}
      sizeBytes={sizeBytes}
      onRemove={{ label: removeLabel, disabled, run: onRemove }}
    />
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
    <StagedFileList fileCount={documents.files.length} busy={documents.busy}>
      {documents.files.map(({ selection }) => (
        <StagedFileChip
          key={selection.selectionHandle}
          name={selection.name}
          sizeBytes={selection.sizeBytes}
          disabled={documents.busy}
          removeLabel={t('collaboration.files.remove', 'Remove {{name}}', {
            name: selection.name
          })}
          onRemove={() => documents.remove(selection.selectionHandle)}
        />
      ))}
    </StagedFileList>
  )
}

/** The server no longer has the file; anything else may pass, so it can be tried again. */
function fileIsGone(result: CollaborationResult<unknown>): boolean {
  return !result.ok && (result.error.status === 404 || result.error.status === 410)
}

/** A file in a shared space. It opens in the desktop's preview, or downloads where there is none. */
export function SharedFileAttachment({
  layout,
  tone,
  spaceId,
  document,
  disabled,
  useStoredFilename
}: {
  layout: Exclude<FileAttachmentLayout, 'composer'>
  tone: FileAttachmentTone
  spaceId: string
  document: ChatDocumentAttachment
  disabled?: boolean
  /** The shown name is only a label, so the file downloads under the name it was stored with. */
  useStoredFilename?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [downloading, setDownloading] = useState(false)
  const [gone, setGone] = useState(false)
  const percent = useChatFileDownloadPercent(document.revisionId)
  const files = window.api?.collaboration?.files
  const { name, fileId, revisionId } = document
  const revision = { spaceId, fileId, revisionId }
  const take = async <T,>(request: Promise<CollaborationResult<T>>): Promise<T> => {
    const result = await request
    if (!result.ok) {
      setGone(fileIsGone(result))
      throw new Error(result.error.code)
    }
    return result.value
  }
  const download = async (): Promise<void> => {
    if (!files || downloading) {
      return
    }
    beginChatFileDownload(revisionId)
    setDownloading(true)
    try {
      await take(files.download({ ...revision, name: useStoredFilename ? undefined : name }))
    } finally {
      setDownloading(false)
    }
  }
  const save = (): void => {
    void download().catch(() => {
      toast.error(t('collaboration.files.downloadFailed', 'Could not open this file.'))
    })
  }
  const preview =
    files?.preview && isLocalDesktopHost()
      ? (): void =>
          openSharedBrowserFilePreview(
            name,
            async () => (await take(files.preview(revision))).filePath,
            download
          )
      : null
  const copyFile = sharedCopyFile(spaceId, document)
  const saveAction: FileAttachmentAction = {
    name: t('collaboration.files.save', 'Save {{name}}', { name }),
    icon: Download,
    run: save
  }
  const actions: FileAttachmentAction[] = [saveAction]
  if (layout === 'standalone') {
    if (preview && isBrowserPreviewDocument(name)) {
      actions.unshift({
        name: t('collaboration.files.preview', 'Preview {{name}}', { name }),
        icon: Eye,
        run: preview
      })
    }
    if (chatCopyFileAttribute(copyFile)) {
      actions.push({
        name: t('collaboration.files.copy', 'Copy {{name}}', { name }),
        icon: Copy,
        run: () => void copyChatAttachmentFromMenu(copyFile, 'file')
      })
    }
  }
  const status: FileAttachmentStatus | undefined = downloading
    ? { kind: 'busy', label: t('collaboration.files.downloading', 'Downloading'), percent }
    : gone
      ? { kind: 'unavailable', label: t('collaboration.files.gone', 'Unavailable') }
      : undefined
  return (
    <FileAttachment
      layout={layout}
      tone={tone}
      name={name}
      sizeBytes={document.sizeBytes}
      status={status}
      disabled={disabled}
      open={files ? { title: name, onOpen: preview ?? save } : null}
      actions={files ? actions : undefined}
      copyFile={copyFile}
    />
  )
}

export function messageHasDocuments(message: MessageView): boolean {
  return (
    Boolean(message.localDocuments?.length) || chatDocumentAttachments(message.metadata).length > 0
  )
}

/** Every file a message carries, sent or on its way; nothing when it has none. */
export function ChatMessageDocuments({
  message,
  layout,
  tone,
  disabled,
  onRetry,
  className
}: {
  message: MessageView
  layout: Exclude<FileAttachmentLayout, 'composer'>
  tone: FileAttachmentTone
  disabled: boolean
  /** Sends a message whose files did not go out again. */
  onRetry?: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const documents = chatDocumentAttachments(message.metadata)
  const local = message.localDocuments ?? []
  const fileCount = documents.length + local.length
  if (fileCount === 0) {
    return null
  }
  return (
    <FileAttachmentList layout={layout} fileCount={fileCount} className={className}>
      {documents.map((document) => (
        <SharedFileAttachment
          key={`${document.fileId}:${document.revisionId}`}
          layout={layout}
          tone={tone}
          spaceId={message.conversationId}
          document={document}
          disabled={disabled}
        />
      ))}
      {local.map(({ name, sizeBytes }, index) => (
        <FileAttachment
          key={index}
          layout={layout}
          tone={tone}
          name={name}
          sizeBytes={sizeBytes}
          disabled={disabled}
          status={
            message.state === 'failed'
              ? {
                  kind: 'failed',
                  label: t('collaboration.files.notSent', 'Not sent'),
                  retry: onRetry && {
                    label: t('collaboration.files.retry', 'Retry'),
                    name: t('collaboration.files.retrySend', 'Retry sending {{name}}', { name }),
                    run: onRetry
                  }
                }
              : {
                  // The whole file goes up in one request, so there is no progress in between to show.
                  kind: 'busy',
                  label: t('collaboration.files.uploading', 'Uploading'),
                  percent: null
                }
          }
        />
      ))}
    </FileAttachmentList>
  )
}
