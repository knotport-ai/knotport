// Native `<textarea>` paired with a pixel-aligned scroll-synced backdrop that renders inline
// `@mention` range highlights (including multi-word bot/person names like `@Remember anything`)
// without altering caret position, selection, IME composition, or Backspace editing.
import { useCallback, useMemo, useRef, type RefObject } from 'react'
import { cn } from '@/lib/class-names'
import { splitMessageBodyWithMentions, type MentionLabelHint } from '../message-mention-segments'

const NO_HINTS: readonly MentionLabelHint[] = []

// Paint-only pill highlight: 0px horizontal padding/margin and identical font-weight keep
// backdrop glyph positions pixel-locked to the underlying `<textarea>` caret.
// Why accent ink on the accent's 14% wash: the fill itself misses 4.5:1 on its own wash; the ink
// clears it for every app icon (app-icon-accent.test.ts).
export const COMPOSER_MENTION_HIGHLIGHT_CLASS =
  'mx-0 rounded-[3px] bg-theme-accent/14 px-0 font-normal text-theme-accent-ink shadow-[-2px_0_0_color-mix(in_srgb,var(--color-theme-accent)_14%,transparent),2px_0_0_color-mix(in_srgb,var(--color-theme-accent)_14%,transparent)] [box-decoration-break:clone]'

const SHARED_MIRROR_TEXT_CLASS =
  'block w-full border-0 font-sans font-normal tracking-normal whitespace-pre-wrap break-words scrollbar-sleek overflow-y-auto'

export function MentionHighlightTextarea({
  textareaRef,
  value,
  mentionHints = NO_HINTS,
  className,
  onScroll,
  ...rest
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> & {
  textareaRef?: RefObject<HTMLTextAreaElement | null>
  value: string
  mentionHints?: readonly MentionLabelHint[]
}): React.JSX.Element {
  const backdropRef = useRef<HTMLDivElement>(null)
  const segments = useMemo(
    () =>
      /[@\uff20]/.test(value) ? splitMessageBodyWithMentions(value, undefined, mentionHints) : null,
    [value, mentionHints]
  )
  const hasHighlight = useMemo(
    () => Boolean(segments?.some((segment) => segment.kind === 'mention')),
    [segments]
  )

  const handleScroll = useCallback(
    (event: React.UIEvent<HTMLTextAreaElement>) => {
      if (backdropRef.current) {
        backdropRef.current.scrollTop = event.currentTarget.scrollTop
        backdropRef.current.scrollLeft = event.currentTarget.scrollLeft
      }
      onScroll?.(event)
    },
    [onScroll]
  )

  // Mirror trailing newline so backdrop height matches textarea scrollHeight on empty final lines.
  const trailingSpacer = value.endsWith('\n') ? '\u200b' : ''

  return (
    <div className="relative w-full min-w-0">
      {hasHighlight && segments ? (
        <div
          ref={backdropRef}
          aria-hidden="true"
          data-mention-highlight-backdrop=""
          className={cn(
            SHARED_MIRROR_TEXT_CLASS,
            className,
            // Scrolls like the textarea, so a scrollbar that takes width wraps both alike.
            'pointer-events-none absolute inset-0 [scrollbar-color:transparent_transparent]! text-chat-foreground-strong select-none'
          )}
        >
          {segments.map((segment, index) =>
            segment.kind === 'mention' ? (
              <span
                key={index}
                data-composer-mention-highlight={segment.mentionKind}
                className={COMPOSER_MENTION_HIGHLIGHT_CLASS}
              >
                {segment.text}
              </span>
            ) : (
              <span key={index}>{segment.text}</span>
            )
          )}
          {trailingSpacer}
        </div>
      ) : null}
      <textarea
        ref={textareaRef}
        value={value}
        onScroll={handleScroll}
        className={cn(
          SHARED_MIRROR_TEXT_CLASS,
          className,
          // A textarea keeps its `rows` height unless told to follow its text, so a second line would
          // scroll away. The caller's min and max heights bound the growth.
          'relative z-10 field-sizing-content resize-none',
          hasHighlight &&
            'text-transparent caret-chat-foreground-strong selection:bg-theme-accent/25'
        )}
        {...rest}
      />
    </div>
  )
}
