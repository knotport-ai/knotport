import { useContext } from 'react'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { isKpUiFenceLanguage } from '../../../../../shared/kp-ui/compiler/kp-ui-message-blocks'
import { nativeChatCodeText } from '../markdown/code/native-chat-code-text'
import { NativeChatCodeBlock } from '../markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdownCodeBlockContext } from '../markdown/native-chat-markdown-code-block-context'
import { useKpUiMessage } from './kp-ui-message-context'
import { KpUiBlockView } from './KpUiBlockView'
import { KpUiReadableBlock } from './KpUiReadableBlock'

type CodeBlockProps = {
  children?: React.ReactNode
  language?: string
  sourceLine?: number
  fenceClosed?: boolean
  nested?: boolean
}

/** Where a block at `line` comes among those counted from 0 at `blockLines`, which leave it out. */
function placeBetween(blockLines: readonly number[], line: number): number {
  return blockLines.filter((start) => start < line).length - 1 / (line + 1)
}

/** A reply's code block: a visual where the fence says `kp-ui`, and code everywhere else. */
export function KpUiReplyCodeBlock(
  props: CodeBlockProps & { deferHighlight?: boolean }
): React.JSX.Element {
  const message = useKpUiMessage()
  const { growing } = useContext(NativeChatMarkdownCodeBlockContext)
  const { language, sourceLine, fenceClosed = false, nested = false } = props
  const index = message?.blockLines.indexOf(sourceLine ?? -1) ?? -1
  // A fence in a list or quote is not one of the message's blocks, and stays code. By its line alone
  // one indented in a list can look like a block; a Bot's own chat draws it, a shared one does not.
  const example = nested && (index === -1 || message?.readOnly === true)
  if (!isKpUiFenceLanguage(language) || example) {
    return <NativeChatCodeBlock {...props} />
  }
  const source = nativeChatCodeText(props.children).replace(/\n$/, '')
  const settled = !growing || fenceClosed
  const readable = (place: number): React.JSX.Element => (
    <KpUiReadableBlock
      place={place}
      source={source}
      settled={settled}
      growing={growing}
      message={sourceLine === undefined ? null : message}
    />
  )
  if (!message || index === -1) {
    return readable(placeBetween(message?.blockLines ?? [], sourceLine ?? 0))
  }
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="native-chat.kp-ui-block"
      surface="terminal-workbench"
      resetKey={message.messageId}
      fallback={() => readable(index)}
    >
      <KpUiBlockView
        key={index}
        index={index}
        source={source}
        settled={settled}
        growing={growing}
        message={message}
      />
    </RecoverableRenderErrorBoundary>
  )
}

/** For a transcript that is not windowed, where code is coloured once it is on screen. */
export function KpUiDeferredReplyCodeBlock(props: CodeBlockProps): React.JSX.Element {
  return <KpUiReplyCodeBlock {...props} deferHighlight />
}
