// A line's answer folded to one row on the waiting ask's card ("✓ Label: answer"), and what a
// held answer carries besides its words: its images as the comment box's thumbnails, numbered as in
// the box, and its files as the comment card's file links.
import { useContext } from 'react'
import { basename } from '@/lib/path'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  botItemHeldAnswerShown,
  type BotItemHeldAnswer
} from '../../../../../shared/bots/bot-item-held-answers'
import { stripImagePromptMarker } from '../../../../../shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import { NativeChatImageAttachmentPreview } from '../../native-chat/attachments/chips/NativeChatImageAttachmentPreview'
import { NativeChatMarkdownImageOwnerContext } from '../../native-chat/media/images/native-chat-markdown-image-owner'
import { BotItemCommentFiles } from './BotItemCommentFiles'

/** A line's answer as its folded line shows it: a held one's words, with what rides along beside them;
 *  an answer given or on its way, as its words. */
export function botItemShownAnswer(answer: BotItemHeldAnswer | string): {
  words: string
  images: readonly string[]
  files: readonly string[]
} {
  if (typeof answer === 'string') {
    // A send on its way: its images show on its comment, so their marks go (an image alone keeps it).
    return { words: stripImagePromptMarker(answer).trim() || answer, images: [], files: [] }
  }
  const { words, files } = botItemHeldAnswerShown(answer)
  // Images or files alone read as their names.
  return {
    words: words || [...answer.images, ...files].map((path) => basename(path)).join(', '),
    images: answer.images,
    files
  }
}

export function BotItemHeldAnswerAttachments({
  images,
  files,
  className
}: {
  images: readonly string[]
  files: readonly string[]
  className?: string
}): React.JSX.Element | null {
  const target = useContext(NativeChatMarkdownImageOwnerContext)?.runtimeContext?.target
  if (images.length === 0 && files.length === 0) {
    return null
  }
  const hostEnvironmentId = (target && runtimeTargetEnvironmentId(target)) ?? undefined
  return (
    <div className={className}>
      {images.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-2">
          {images.map((path, index) => (
            <NativeChatImageAttachmentPreview
              key={path}
              attachment={{ id: path, path }}
              hostEnvironmentId={hostEnvironmentId}
              number={index + 1}
            />
          ))}
        </div>
      ) : null}
      <BotItemCommentFiles paths={files} />
    </div>
  )
}
