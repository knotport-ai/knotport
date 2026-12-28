import { useContext } from 'react'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { isDraftFenceLanguage } from '../../../../../../shared/markdown/draft-fences'
import { KpUiReplyCodeBlock } from '../../kp-ui/KpUiReplyCodeBlock'
import { nativeChatCodeText } from '../code/native-chat-code-text'
import { NativeChatCodeBlock } from '../code/NativeChatCodeBlock'
import { NativeChatMarkdownCodeBlockContext } from '../native-chat-markdown-code-block-context'
import { NativeChatDraftBlock } from './NativeChatDraftBlock'

/** A reply's code block: a draft or a visual where its fence says so, and code everywhere else. */
export function NativeChatReplyCodeBlock(props: {
  children?: React.ReactNode
  language?: string
  sourceLine?: number
  fenceClosed?: boolean
  nested?: boolean
}): React.JSX.Element {
  const { rowKey, growing } = useContext(NativeChatMarkdownCodeBlockContext)
  const { language, fenceClosed = false, nested = true } = props
  // One inside a list or a quote is an example of a draft, and stays code.
  if (nested || !isDraftFenceLanguage(language)) {
    return <KpUiReplyCodeBlock {...props} />
  }
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="native-chat.draft-block"
      surface="terminal-workbench"
      resetKey={rowKey}
      fallback={() => <NativeChatCodeBlock {...props} />}
    >
      <NativeChatDraftBlock
        source={nativeChatCodeText(props.children).replace(/\n$/, '')}
        settled={!growing || fenceClosed}
      />
    </RecoverableRenderErrorBoundary>
  )
}
