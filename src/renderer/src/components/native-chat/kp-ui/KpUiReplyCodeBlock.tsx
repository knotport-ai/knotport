import { useContext } from 'react'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { isKpUiFenceLanguage } from '../../../../../shared/kp-ui/compiler/kp-ui-message-blocks'
import { nativeChatCodeText } from '../markdown/code/native-chat-code-text'
import { NativeChatCodeBlock } from '../markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdownCodeBlockContext } from '../markdown/native-chat-markdown-code-block-context'
import { useKpUiMessage } from './kp-ui-message-context'
import { KpUiBlockView } from './KpUiBlockView'

type CodeBlockProps = {
  children?: React.ReactNode
  language?: string
  sourceLine?: number
  fenceClosed?: boolean
}

/** A reply's code block: a visual where the fence says `kp-ui`, and code everywhere else. */
export function KpUiReplyCodeBlock(props: CodeBlockProps): React.JSX.Element {
  const message = useKpUiMessage()
  const { growing } = useContext(NativeChatMarkdownCodeBlockContext)
  const { language, sourceLine, fenceClosed = false } = props
  // A fence in a list or quote is not one of the message's blocks, and stays code.
  const index =
    message && isKpUiFenceLanguage(language) ? message.blockLines.indexOf(sourceLine ?? -1) : -1
  if (!message || index === -1) {
    return <NativeChatCodeBlock {...props} />
  }
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="native-chat.kp-ui-block"
      surface="terminal-workbench"
      resetKey={message.messageId}
      fallback={() => <NativeChatCodeBlock {...props} />}
    >
      <KpUiBlockView
        key={index}
        index={index}
        source={nativeChatCodeText(props.children).replace(/\n$/, '')}
        settled={!growing || fenceClosed}
        message={message}
      />
    </RecoverableRenderErrorBoundary>
  )
}
