import { cn } from '@/lib/class-names'
import { memo, useRef, type ComponentProps } from 'react'
import { NativeChatMarkdown } from './NativeChatMarkdown'
import { useNativeChatPacedText } from './use-native-chat-paced-text'
import { useKeptMathSelection } from './use-kept-math-selection'
import { MarkdownWordBirthContext } from '@/components/comment-markdown/CommentMarkdownWords'
import { useStreamingTextEffect } from '../streaming-text/use-streaming-text-effect'
import { useStreamingReplyText } from '../streaming-text/use-streaming-reply-text'

/** A save the reveal takes in changes its state, not the text drawn yet; that renders no reply. */
const PacedMarkdownBody = memo(NativeChatMarkdown)

/** Isolate paced text updates so animation frames do not rerender the rest of the row. */
export function NativeChatPacedMarkdown({
  rowKey,
  content,
  streaming,
  savedRevision,
  ...props
}: Omit<
  ComponentProps<typeof NativeChatMarkdown>,
  'growing' | 'fadeFrom' | 'fadeHold' | 'fadeAnimates' | 'wordsBlurIn'
> & {
  rowKey: string
  streaming: boolean
  /** The row's saved journal revision, where it has one. */
  savedRevision?: number
}): React.JSX.Element {
  const root = useRef<HTMLDivElement | null>(null)
  const effect = useStreamingTextEffect()
  const paced = useNativeChatPacedText(rowKey, content, streaming, root, savedRevision, effect)
  const growing = streaming || paced.revealing
  useKeptMathSelection(root, growing)
  useStreamingReplyText(
    root,
    effect,
    growing,
    !paced.fadeAnimates || (paced.fadeFrom ?? 0) >= paced.text.length
  )
  return (
    <MarkdownWordBirthContext value={paced.wordBornAt}>
      <PacedMarkdownBody
        {...props}
        // Retiring the previous reply's controls already costs a line. Reserve
        // the incoming line until the reveal clock paints its first words.
        className={cn(props.className, streaming && content && !paced.text && 'min-h-lh')}
        ref={root}
        rowKey={rowKey}
        content={paced.text}
        streaming={growing}
        aria-busy={growing || undefined}
        fadeFrom={paced.fadeFrom}
        fadeHold={paced.fadeHold}
        fadeAnimates={paced.fadeAnimates}
        wordsBlurIn={effect === 'blur-in'}
      />
    </MarkdownWordBirthContext>
  )
}
