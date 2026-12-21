import type { Translate } from '@/i18n/use-translate'
import { captureNativeChatPendingAttachments } from '../../native-chat/attachments/chips/capture-native-chat-pending-attachments'
import {
  retainNativeChatAttachmentPreview,
  releaseNativeChatAttachmentPreview
} from '../../native-chat/attachments/chips/native-chat-attachment-preview-lease'
import type { NativeChatComposerImageAttachment } from '../../native-chat/attachments/chips/native-chat-image-attachment'
import type { NativeChatComposerDraft } from '../../native-chat/drafts/native-chat-composer-draft-storage'
import { projectNativeChatPastedText } from '../../native-chat/paste/native-chat-composer-pasted-text-references'
import {
  isAgentConvertibleImagePath,
  isAgentInlineImagePath
} from '../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { formatNativeChatFileReference } from '../../../../../shared/native-chat/input/composer/agent-image-paste'
import { imageReferencesToPromptMarkers } from '../../../../../shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import type { BotItemCommentPreparation } from '../../../../../shared/bots/bot-item-pending-comments'

export function botItemCommentAttachmentInput(
  scopeKey: string,
  draft: string,
  submitted: NativeChatComposerDraft,
  images: readonly NativeChatComposerImageAttachment[],
  t: Translate
) {
  const intake = images.filter(({ pending }) => pending)
  const sent = images.filter(
    ({ path, pendingName }) =>
      path ||
      !pendingName ||
      isAgentInlineImagePath(pendingName) ||
      isAgentConvertibleImagePath(pendingName)
  )
  // Chips become the [Image #N] of the images sent, as chat numbers them.
  const words = imageReferencesToPromptMarkers(
    projectNativeChatPastedText(draft, submitted.pastedTextFiles),
    sent.map((image) => image.id)
  ).trim()
  const paths = sent.map(({ path, pendingName }) => path || pendingName || 'image.png')

  const names = intake.flatMap((file) =>
    sent.includes(file) || !file.pendingName ? [] : [file.pendingName]
  )
  const prepare = (): BotItemCommentPreparation | undefined => {
    if (!intake.length) {
      return undefined
    }
    const acquired = captureNativeChatPendingAttachments(
      scopeKey,
      intake.map(({ id }) => id)
    )
    const previews = sent.map(({ previewUrl }) => previewUrl ?? '')
    previews.forEach(retainNativeChatAttachmentPreview)
    return {
      names,
      previews,
      start: async () => {
        const results = await acquired.results
        const pathsById = new Map(intake.map(({ id }, index) => [id, results[index]]))
        if (results.some((result) => !result)) {
          throw new Error(
            t(
              'components.native-chat.composer.attachmentPreparationFailed',
              'An attachment could not be prepared. Attach it again and retry.'
            )
          )
        }
        return {
          paths: sent.flatMap(({ id, path }) => {
            const result = pathsById.get(id)
            return result?.file ? [] : [result?.path ?? path]
          }),
          append: results
            .flatMap((result) => (result?.file ? [formatNativeChatFileReference(result.path)] : []))
            .join(' ')
        }
      },
      release: () => {
        acquired.release()
        previews.forEach(releaseNativeChatAttachmentPreview)
      }
    }
  }
  return { text: words, paths, prepare }
}
