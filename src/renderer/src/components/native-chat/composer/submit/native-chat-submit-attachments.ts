import { isChatAttachmentStorePath } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import type { NativeChatComposerImageAttachment } from '../../attachments/chips/native-chat-image-attachment'
import { captureNativeChatPendingAttachments } from '../../attachments/chips/capture-native-chat-pending-attachments'
import { appendToNativeChatComposerDraft } from '../../drafts/native-chat-composer-draft-store'
import {
  captureNativeChatStagedInput,
  hasNativeChatStagedFiles,
  stageNativeChatDraftFile
} from '../../drafts/native-chat-draft-attachment-staging'
import type { StructuredAgentSessionAttachmentPreparation } from '../../session/structured/delivery/structured-agent-session-send-slot'
import type { NativeChatStructuredComposerTransport } from './native-chat-structured-composer-transport'
import { nativeChatStructuredPrompt } from './native-chat-structured-composer-dispatch'
import { translate } from '@/i18n/i18n'
import { formatNativeChatFileReference } from '../../../../../../shared/native-chat/input/composer/agent-image-paste'
import {
  isAgentConvertibleImagePath,
  isAgentInlineImagePath
} from '../../../../../../shared/native-chat/input/composer/agent-inline-image-types'

export function prepareNativeChatComposerAttachments(
  draftScopeKey: string,
  text: string,
  attachments: readonly NativeChatComposerImageAttachment[],
  structuredTransport: NativeChatStructuredComposerTransport,
  hostCommand: boolean
) {
  const pending = attachments.filter(({ pending }) => pending)
  const stagedInput =
    !hostCommand &&
    !structuredTransport.attachmentStagingScope &&
    hasNativeChatStagedFiles(draftScopeKey)
      ? captureNativeChatStagedInput(draftScopeKey, { text, attachments })
      : undefined
  let transferPending: ReturnType<typeof captureNativeChatPendingAttachments> | undefined
  const images = attachments.filter(
    ({ pending, pendingName }) =>
      !pending ||
      (structuredTransport.acceptsImages !== false &&
        (!pendingName ||
          isAgentInlineImagePath(pendingName) ||
          isAgentConvertibleImagePath(pendingName)))
  )
  const fileNames = pending.flatMap((file) =>
    images.includes(file) ? [] : [file.pendingName ?? '']
  )
  const prepareAttachments: StructuredAgentSessionAttachmentPreparation | undefined =
    pending.length > 0 || stagedInput
      ? async (input) => {
          const acquired = await transferPending?.results
          if (!acquired) {
            return stagedInput ? stagedInput.prepare(input, structuredTransport) : input
          }
          if (acquired.some((result) => !result)) {
            throw new Error(
              translate(
                'components.native-chat.composer.attachmentPreparationFailed',
                'An attachment could not be prepared. Attach it again and retry.'
              )
            )
          }
          const byId = new Map(pending.map((chip, index) => [chip.id, acquired[index]!]))
          const resolvedImages = attachments.flatMap((image) => {
            const result = byId.get(image.id)
            if (result?.file) {
              return []
            }
            return [{ ...image, ...result }]
          })
          const files = acquired.flatMap((result) => (result?.file ? [result.path] : []))
          const prompt = nativeChatStructuredPrompt(
            [text, ...files.map(formatNativeChatFileReference)].filter(Boolean).join('\n'),
            resolvedImages
          )
          const prepared = {
            text: prompt,
            attachments: resolvedImages.map(({ path, previewUrl, connectionId }) => ({
              path,
              previewUri: previewUrl ?? '',
              connectionId
            })),
            fileAttachments: files
          }
          if (!stagedInput) {
            return prepared
          }
          const staged = await stagedInput.prepare(prepared, structuredTransport)
          return {
            ...staged,
            fileAttachments: [...new Set([...files, ...staged.fileAttachments])]
          }
        }
      : undefined

  const release = () => {
    transferPending?.release()
    stagedInput?.release()
  }
  return {
    text: [text, ...fileNames].filter(Boolean).join('\n'),
    images,
    hasPending: () => transferPending !== undefined,
    request: prepareAttachments
      ? {
          prepareAttachments,
          onCreated: () => {
            if (pending.length) {
              transferPending = captureNativeChatPendingAttachments(
                draftScopeKey,
                pending.map(({ id }) => id)
              )
            }
          },
          onSettled: release
        }
      : {},
    release,
    restore: () => {
      const acquired = transferPending?.resolved
      if (!acquired) {
        return
      }
      const restored = pending.flatMap(({ id, pendingName }) => {
        const result = acquired.get(id)
        return result?.file || result === undefined
          ? []
          : [
              result
                ? { id, ...result }
                : {
                    id,
                    path: '',
                    unavailableName:
                      pendingName ??
                      translate('components.native-chat.composer.pastedImageLabel', 'Pasted image')
                  }
            ]
      })
      const files = [...acquired.values()].flatMap((result) => {
        if (!result?.file) {
          return []
        }
        if (isChatAttachmentStorePath(result.path)) {
          stageNativeChatDraftFile(draftScopeKey, result.path)
        }
        return [formatNativeChatFileReference(result.path)]
      })
      appendToNativeChatComposerDraft(draftScopeKey, {
        text: files.join(' '),
        images: restored
      })
    }
  }
}
