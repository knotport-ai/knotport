import { cn } from '@/lib/class-names'
import { memo, useRef, type ComponentProps } from 'react'
import { NativeChatMarkdown } from './NativeChatMarkdown'
import { useNativeChatPacedText } from './use-native-chat-paced-text'
import { useLiveReplyText } from './use-live-reply-text'
import { useKeptMathSelection } from './use-kept-math-selection'
import {
  MarkdownWordBirthContext,
  MarkdownWordElementsContext
} from '@/components/comment-markdown/CommentMarkdownWords'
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
  liveWords,
  ...props
}: Omit<
  ComponentProps<typeof NativeChatMarkdown>,
  'growing' | 'fadeFrom' | 'fadeHold' | 'fadeAnimates' | 'wordsBlurIn'
> & {
  rowKey: string
  streaming: boolean
  /** The row's saved journal revision, where it has one. */
  savedRevision?: number
  /** Set where the row can take its reply's text itself (see useLiveReplyText). */
  liveWords?: (text: string) => string | null
}): React.JSX.Element {
  const root = useRef<HTMLDivElement | null>(null)
  const effect = useStreamingTextEffect()
  const live = useLiveReplyText(rowKey, content, streaming, liveWords)
  const paced = useNativeChatPacedText(
    rowKey,
    live.text,
    streaming,
    root,
    savedRevision,
    effect,
    live
  )
  const growing = streaming || paced.revealing
  useKeptMathSelection(root, growing)
  useStreamingReplyText(
    root,
    effect,
    growing,
    !paced.fadeAnimates || (paced.fadeFrom ?? 0) >= paced.text.length
  )
  return (
    <MarkdownWordElementsContext value={effect === 'blur-in'}>
      <MarkdownWordBirthContext value={paced.wordBornAt}>
        <PacedMarkdownBody
          {...props}
          // Retiring the previous reply's controls already costs a line. Reserve
          // the incoming line until the reveal clock paints its first words.
          className={cn(props.className, streaming && live.text && !paced.text && 'min-h-lh')}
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
    </MarkdownWordElementsContext>
  )
}
