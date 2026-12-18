import { readLocalImagePreview } from '@/components/editor/document-images/local-image-src-reader'
import { chatImageAccess } from '@/lib/files/access/local-file-access'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { NativeChatBlock } from '../../../../shared/native-chat/native-chat-types'
import { imageMedia, type SelectedMedia } from './batch-attachments'
import type { BatchMessage, MessageBatch } from './message-batch'

export function nativeImage(
  block: Extract<NativeChatBlock, { type: 'image-ref' }>,
  owner?: RuntimeFileOperationArgs | null
): SelectedMedia {
  const path = block.path
  const image = imageMedia(
    path && !path.startsWith('data:') ? path : block.alt || 'image.png',
    block.url ?? path
  )
  if (
    !owner ||
    owner.target.kind !== 'local' ||
    owner.connectionId ||
    block.url ||
    !path ||
    !/^(?:\/[^/]|[A-Za-z]:[\\/])/.test(path)
  ) {
    return image
  }
  return {
    ...image,
    readImage: async () => {
      const file = await readLocalImagePreview(path, undefined, owner, chatImageAccess())
      return file.isBinary && file.content
        ? `data:${file.mimeType};base64,${file.content}`
        : undefined
    }
  }
}

export async function resolveBatchImages(batch: MessageBatch): Promise<MessageBatch> {
  const messages: BatchMessage[] = []
  for (const message of batch.messages) {
    const media: SelectedMedia[] = []
    for (const item of message.media ?? []) {
      if (item.readImage) {
        const data = await item.readImage().catch(() => undefined)
        media.push(imageMedia(item.name, data))
      } else {
        media.push(item)
      }
    }
    messages.push({ ...message, media })
  }
  return { ...batch, messages }
}
