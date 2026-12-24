// The words of something the person said in the chat: their prompts, and their comments on items.
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { ForwardedMessageCard } from '@/components/forward-message/ForwardedMessageCard'
import { parseForwardedMessage } from '@/components/forward-message/forwarded-message-model'
import { CHAT_BUBBLE_FILES_INSET_CLASS } from '@/components/people/chat-bubble-shape'
import { KpUiSubmissionSummary } from '../../kp-ui/KpUiSubmissionSummary'
import { parseKpUiSubmission } from '../../../../../../shared/kp-ui/kp-ui-submission'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatTextAttachments } from '../../media/text/NativeChatTextAttachments'
import { NativeChatUserMessageFold } from './NativeChatUserMessageFold'

export function NativeChatUserMessageBody({
  messageId,
  markdown,
  drawnMarkdown,
  structuredAttachments = false,
  runtimeContext,
  onRefolded
}: {
  messageId: string
  markdown: string
  /** A Slack message's drawn form; copy and folding keep `markdown`. */
  drawnMarkdown?: string
  structuredAttachments?: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
  onRefolded?: () => void
}): React.JSX.Element {
  const forwarded = drawnMarkdown === undefined ? parseForwardedMessage(markdown) : null
  const submission = drawnMarkdown === undefined ? parseKpUiSubmission(markdown) : null
  return (
    <NativeChatUserMessageFold
      messageId={messageId}
      markdown={markdown}
      onRefolded={onRefolded}
      // List numbers hang into the bubble's padding; clipping at the text edge cut them off.
      className="-mx-3.5 px-3.5"
    >
      {submission ? (
        <div data-native-chat-find-entry={messageId}>
          <KpUiSubmissionSummary submission={submission} />
        </div>
      ) : forwarded ? (
        <div data-native-chat-find-entry={messageId}>
          <ForwardedMessageCard forwarded={forwarded} variant="embedded" />
        </div>
      ) : (
        <NativeChatTextAttachments
          content={drawnMarkdown ?? markdown}
          structured={structuredAttachments}
          tone="bubble"
          className={CHAT_BUBBLE_FILES_INSET_CLASS}
          runtimeContext={runtimeContext}
          renderText={(text) => (
            <NativeChatMarkdown
              rowKey={messageId}
              data-native-chat-find-entry={messageId}
              content={text}
              variant="document"
              slackMentions={drawnMarkdown !== undefined}
              className="text-sm"
              renderCodeBlock={NativeChatCodeBlock}
            />
          )}
        />
      )}
    </NativeChatUserMessageFold>
  )
}
