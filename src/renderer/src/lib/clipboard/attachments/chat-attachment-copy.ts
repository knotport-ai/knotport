// Copies a chat attachment to the clipboard as what it is: an image's bitmap, or a real file.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { isRemoteWebClientLocation } from '@/app-shell/platform/web-client-location'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'
import {
  extractMessageImageAttachments,
  extractVoiceAttachments
} from '../../../../../shared/conversations/chat-attachments'
import {
  chatDocumentAttachments,
  type ChatDocumentAttachment
} from '../../../../../shared/conversations/chat-document-attachments'
import {
  clipboardImageCopyErrorDescription,
  copyImageToClipboard
} from '../images/clipboard-image-copy'

export type ChatCopyFile =
  /** A file in a shared space, which main fetches; `image` when its bitmap can be copied too. */
  | { kind: 'shared'; spaceId: string; fileId: string; revisionId: string; image: boolean }
  | { kind: 'voice'; dataUrl: string }
  | { kind: 'local'; path: string }

export type ChatCopySource = { kind: 'image'; dataUrl: string } | ChatCopyFile

const IMAGE_FILE_NAME = /\.(?:png|jpe?g|gif|webp|bmp|heic|avif|tiff?)$/i
const COPY_FILE_SELECTOR = '[data-chat-copy-file]'
const VOICE_SELECTOR = '[data-voice-message-bubble]'

export function sharedCopyFile(spaceId: string, document: ChatDocumentAttachment): ChatCopyFile {
  return {
    kind: 'shared',
    spaceId,
    fileId: document.fileId,
    revisionId: document.revisionId,
    image: IMAGE_FILE_NAME.test(document.name)
  }
}

/** Marks an attachment card for the message context menu. A remote browser has no files to paste. */
export function chatCopyFileAttribute(file: ChatCopyFile | null): string | undefined {
  return file && !isRemoteWebClientLocation() ? JSON.stringify(file) : undefined
}

/** The file under a right-click, or the first one inside `target` when `within` is set. */
export function readChatCopyFile(
  target: EventTarget | null,
  { within = false }: { within?: boolean } = {}
): ChatCopyFile | undefined {
  if (!(target instanceof Element) || isRemoteWebClientLocation()) {
    return undefined
  }
  const find = (selector: string): Element | null =>
    within ? target.querySelector(selector) : target.closest(selector)
  const marked = find(COPY_FILE_SELECTOR)?.getAttribute('data-chat-copy-file')
  if (marked) {
    const file: ChatCopyFile = JSON.parse(marked)
    return file
  }
  const dataUrl = find(VOICE_SELECTOR)?.querySelector('audio')?.getAttribute('src')
  return dataUrl ? { kind: 'voice', dataUrl } : undefined
}

/** What a message without words carries, in the order it draws them. */
export function messageCopySources(message: {
  conversationId: string
  metadata?: Record<string, unknown>
}): ChatCopySource[] {
  return [
    ...extractMessageImageAttachments(message.metadata).map(({ dataUrl }) => ({
      kind: 'image' as const,
      dataUrl
    })),
    ...chatDocumentAttachments(message.metadata).map((document) =>
      sharedCopyFile(message.conversationId, document)
    ),
    ...extractVoiceAttachments(message.metadata).map(({ dataUrl }) => ({
      kind: 'voice' as const,
      dataUrl
    }))
  ]
}

async function writeFile(file: ChatCopyFile, as: 'image' | 'file'): Promise<'image' | 'file'> {
  if (file.kind === 'shared') {
    const { spaceId, fileId, revisionId } = file
    const files = window.api.collaboration?.files
    if (!files) {
      throw new Error('collaboration-unavailable')
    }
    const result = await requireCollaboration(files.copy({ spaceId, fileId, revisionId, as }))
    return result.copied
  }
  const result =
    file.kind === 'voice'
      ? await window.api.ui.writeClipboardVoiceMessage(file.dataUrl)
      : await window.api.ui.writeClipboardFile(file.path)
  if (!result.ok) {
    throw new Error(result.reason ?? 'clipboard-write-failed')
  }
  return 'file'
}

/** Copies one attachment; a failure says so and resolves null. */
export async function copyChatAttachment(
  source: ChatCopySource,
  as: 'image' | 'file' = 'file'
): Promise<'image' | 'file' | null> {
  try {
    if (source.kind === 'image') {
      await copyImageToClipboard(await (await fetch(source.dataUrl)).blob())
      return 'image'
    }
    return await writeFile(source, as)
  } catch (error) {
    if (source.kind === 'image') {
      toast.error(
        translate('components.native-chat.composer.copyImageFailed', "Couldn't copy image"),
        { description: clipboardImageCopyErrorDescription(error) }
      )
    } else {
      toast.error(translate('conversations.messageMenu.copyFileFailed', "Couldn't copy the file"))
    }
    return null
  }
}

/** The context menu's copy, which has no button of its own to show a check on. */
export async function copyChatAttachmentFromMenu(
  source: ChatCopySource,
  as: 'image' | 'file'
): Promise<void> {
  const copied = await copyChatAttachment(source, as)
  if (copied) {
    toast.success(
      copied === 'image'
        ? translate('components.native-chat.composer.imageCopied', 'Image copied')
        : translate('conversations.messageMenu.fileCopied', 'File copied')
    )
  }
}

/** A clipboard paste holds one attachment, so a message with several copies its first and says so. */
export async function copyMessageAttachments(sources: readonly ChatCopySource[]): Promise<boolean> {
  const [first] = sources
  if (!first) {
    return false
  }
  const copied = await copyChatAttachment(
    first,
    first.kind === 'shared' && first.image ? 'image' : 'file'
  )
  if (copied && sources.length > 1) {
    toast.info(
      translate(
        'conversations.messageMenu.firstAttachmentCopied',
        'Copied the first of {{count}} attachments. Right-click another one to copy it.',
        { count: sources.length }
      )
    )
  }
  return copied !== null
}
