import { Paperclip, Star } from 'lucide-react'
import { useImperativeHandle, useRef, type ReactNode, type Ref } from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { FLOATING_GLASS_SURFACE } from '@/components/ui/floating-glass'
import {
  getNativeChatMessageDay,
  getNativeChatMessageTimeFormatter
} from '../../../../../../shared/native-chat/transcript/messages/native-chat-message-time'
import { TIMELINE_PREVIEW_HEIGHT_PX } from './timeline-preview-motion'
import { timelineSnippet, type TimelineItem } from './timeline-item'

export type TimelinePreviewCardHandle = {
  element: () => HTMLElement | null
  /** Writes the card in place: a scrub changes it many times a second, and React sits that out. */
  show: (item: TimelineItem, about: { query: string; starred: boolean }) => void
}

function writeSnippet(target: HTMLElement, text: string, query: string): void {
  const { before, match, after } = timelineSnippet(text, query)
  if (!match) {
    target.textContent = before
    return
  }
  const mark = document.createElement('mark')

  mark.textContent = match
  target.replaceChildren(before, mark, after)
}

/** The frosted card beside the bar: who, when and one line of the message. */
export function TimelinePreviewCard({
  ref,
  avatars
}: {
  ref: Ref<TimelinePreviewCardHandle>
  /** Every sender's picture, mounted once and shown by `senderKey`. */
  avatars: ReadonlyMap<string, ReactNode>
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const cardRef = useRef<HTMLDivElement>(null)
  const faces = useRef(new Map<string, HTMLElement>())
  const nameRef = useRef<HTMLSpanElement>(null)
  const timeRef = useRef<HTMLSpanElement>(null)
  const textRef = useRef<HTMLParagraphElement>(null)
  const needsYouRef = useRef<HTMLSpanElement>(null)
  const decisionRef = useRef<HTMLSpanElement>(null)
  const fileRef = useRef<HTMLSpanElement>(null)
  const starRef = useRef<HTMLSpanElement>(null)

  useImperativeHandle(
    ref,
    () => ({
      element: () => cardRef.current,
      show: (item, { query, starred }) => {
        const [name, time, text] = [nameRef.current, timeRef.current, textRef.current]
        if (!name || !time || !text) {
          return
        }
        for (const [key, face] of faces.current) {
          face.hidden = key !== item.senderKey
        }
        const day = getNativeChatMessageDay(Date.now())
        name.textContent = item.senderName
        time.textContent =
          item.timestamp === null
            ? ''
            : getNativeChatMessageTimeFormatter(intlLocale, day).formatCompact(
                new Date(item.timestamp),
                day.date
              )
        writeSnippet(text, item.text, query)
        const marks: [HTMLElement | null, boolean][] = [
          [needsYouRef.current, item.decision === 'open'],
          [decisionRef.current, item.decision === 'settled'],
          [fileRef.current, item.hasFile === true],
          [starRef.current, starred]
        ]
        for (const [mark, shown] of marks) {
          if (mark) {
            mark.hidden = !shown
          }
        }
      }
    }),
    [intlLocale]
  )

  return (
    <div
      ref={cardRef}
      aria-hidden
      data-timeline-preview=""
      style={{ height: TIMELINE_PREVIEW_HEIGHT_PX }}
      // Its own opacity only: fading an ancestor would cut the frost off from what is behind it.
      className={cn(
        'invisible absolute top-0 right-14 z-10 w-75 origin-right rounded-2xl px-3 pt-2 text-popover-foreground will-change-transform',
        FLOATING_GLASS_SURFACE
      )}
    >
      <div className="flex h-4.5 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
        {[...avatars].map(([key, avatar]) => (
          <span
            key={key}
            hidden
            ref={(node) => {
              if (node) {
                faces.current.set(key, node)
              }
              return () => {
                faces.current.delete(key)
              }
            }}
            className="shrink-0"
          >
            {avatar}
          </span>
        ))}
        <span ref={nameRef} className="min-w-0 truncate font-semibold text-popover-foreground" />
        <span ref={timeRef} className="shrink-0 tabular-nums" />
        <span className="flex-1" />
        <span ref={starRef} hidden>
          <Star className="size-3 fill-current" />
        </span>
        <span ref={fileRef} hidden>
          <Paperclip className="size-3" />
        </span>
        <span ref={decisionRef} hidden className="size-1.75 rounded-full bg-unread-bell" />
        <span ref={needsYouRef} hidden className="font-medium text-popover-foreground">
          <span className="me-1.5 inline-block size-1.75 rounded-full bg-unread-bell" />
          {t('components.native-chat.timeline.needsYou', 'Needs you')}
        </span>
      </div>
      <p ref={textRef} className="mt-0.5 truncate text-sm leading-5" />
    </div>
  )
}
