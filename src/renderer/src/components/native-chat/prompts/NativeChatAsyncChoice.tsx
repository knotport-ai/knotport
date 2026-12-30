import { SwapLabel } from '@/components/ui/swap-label'
import { NATIVE_CHAT_DOCK_COLUMN } from '../pane/dock/native-chat-dock-column'
import { ChevronDown, Pencil } from 'lucide-react'
import { type RefObject, useId, useLayoutEffect, useRef, useState } from 'react'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { asyncQuestionPresentation } from '../../../../../shared/native-chat/input/questions/async-question-presentation'
import type { AskQuestion } from '../../../../../shared/native-chat/input/questions/native-chat-ask-types'
import { usePromptCardGutter } from './NativeChatPromptCollapse'
import { useAsyncChoiceReply } from './use-async-choice-reply'
import { NativeChatQuestionOption } from './NativeChatQuestionOption'
import { NativeChatQuestionText } from './NativeChatQuestionText'

// Reuse the shared glass material and reduced-effects fallback without the floating shadow.
const FLAT_GLASS =
  'rounded-[12px] border-[0.75px] border-[color-mix(in_srgb,var(--foreground)_8%,transparent)] bg-(--floating-glass-surface) [-webkit-backdrop-filter:var(--floating-glass-filter)] [backdrop-filter:var(--floating-glass-filter)]'
const ACTION =
  'inline-flex items-center gap-1.5 rounded-[4px] px-1.5 py-1 text-xs leading-4 font-medium text-muted-foreground underline-offset-4 enabled:hover:text-foreground enabled:hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50'
const PROSE = 'min-w-0 break-words [overflow-wrap:anywhere] [&_p]:my-0 [&_p+p]:mt-1.5'

/** Only a single, non-blocking choice with an available composer. The original question
 * and option indices, never the display copy, remain the input to the answer pipeline. */
export function NativeChatAsyncChoice({
  question,
  cardRef,
  selected,
  blocked,
  composerScope,
  onSkip,
  onPick,
  onReview
}: {
  question: AskQuestion
  cardRef: RefObject<HTMLDivElement | null>
  selected: readonly number[]
  blocked: boolean
  composerScope: string
  onSkip: () => void
  onPick: (index: number, via: 'pointer' | 'enter') => void
  onReview: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const gutter = usePromptCardGutter()
  const { title, summary, details } = asyncQuestionPresentation(question)
  const [expanded, setExpanded] = useState(false)
  const reply = useAsyncChoiceReply(composerScope, question)
  const detailId = useId()
  const panel = useRef<HTMLUListElement>(null)
  const detail = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  // Grow over the transcript, not through the dock. The composer and the reader's
  // scroll anchor stay put. A small pane still uses the dock's ordinary scroll fallback.
  useLayoutEffect(() => {
    const surface = panel.current
    const content = detail.current
    const pane = surface?.closest('[data-native-chat-root]')
    if (!surface || !content || !pane || !expanded) {
      return
    }
    const fit = (): void => {
      const top =
        surface.getBoundingClientRect().top - Number.parseFloat(surface.style.marginTop || '0')
      const room = Math.max(0, top - pane.getBoundingClientRect().top - 48)
      surface.style.marginTop = `-${Math.min(room, content.getBoundingClientRect().height)}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(content)
    observer.observe(pane)
    return () => {
      observer.disconnect()
      surface.style.marginTop = ''
    }
  }, [expanded])
  return (
    <div
      ref={cardRef}
      data-native-chat-question-card
      data-native-chat-question-options={question.options.length}
      role="group"
      aria-label={question.question}
      aria-busy={blocked}
      tabIndex={-1}
      className={cn(gutter, 'relative flex min-h-0 shrink flex-col pt-2 outline-none')}
    >
      <div className={cn(NATIVE_CHAT_DOCK_COLUMN, 'flex min-h-0 flex-col')}>
        <ul
          ref={panel}
          aria-live="polite"
          data-native-chat-dock-clip
          className={cn(
            'scrollbar-sleek relative z-[1] min-h-0 overflow-y-auto text-xs text-card-foreground',
            FLAT_GLASS
          )}
          onKeyDown={(event) => {
            if (expanded && event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.stopPropagation()
              onReview()
              setExpanded(false)
              toggle.current?.focus({ preventScroll: true })
            }
          }}
        >
          <li>
            <div data-native-chat-dock-content className="px-4 pt-3.5 pb-3.5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <div className="flex min-w-[min(20ch,100%)] flex-1 items-start gap-2">
                  <BotItemStatusGlyph
                    status="needs_you"
                    size="menu"
                    inheritColor
                    className="mt-0.5 text-muted-foreground"
                  />
                  <div className="min-w-0">
                    <NativeChatQuestionText className={PROSE} content={title} />
                    {summary && (
                      <div className="mt-1 text-xs leading-[1.42] break-words text-muted-foreground">
                        {summary}
                      </div>
                    )}
                  </div>
                </div>
                {details && (
                  <button
                    ref={toggle}
                    type="button"
                    className={cn(
                      ACTION,
                      'relative gap-1 px-0.5 py-0.5 after:absolute after:-inset-y-0.5 after:inset-x-0'
                    )}
                    aria-controls={detailId}
                    aria-expanded={expanded}
                    onClick={() => {
                      onReview()
                      setExpanded(!expanded)
                    }}
                  >
                    {expanded
                      ? t('components.native-chat.question.hideDetails', 'Hide details')
                      : t('components.native-chat.question.showDetails', 'View details')}
                    <ChevronDown
                      aria-hidden
                      strokeWidth={1.65}
                      className={cn('size-3', expanded && 'rotate-180')}
                    />
                  </button>
                )}
              </div>
              {details && (
                <div ref={detail} id={detailId} hidden={!expanded} className="pt-3">
                  {expanded && (
                    <div
                      role="region"
                      aria-label={title}
                      tabIndex={0}
                      data-question-details
                      className="scrollbar-sleek max-h-[min(35vh,18rem)] overflow-y-auto border-t border-[color-mix(in_srgb,var(--foreground)_9%,transparent)] pt-2.5"
                    >
                      <NativeChatQuestionText className={PROSE} content={details} />
                    </div>
                  )}
                </div>
              )}
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="-ml-1 flex items-center gap-1">
                  <button
                    type="button"
                    disabled={blocked || reply.anotherReply}
                    onClick={(event) => {
                      onReview()
                      reply.toggle(event.currentTarget)
                    }}
                    className={ACTION}
                  >
                    <Pencil aria-hidden strokeWidth={1.65} className="size-3.5" />
                    {reply.answering
                      ? t('components.native-chat.reply.cancel', 'Cancel reply')
                      : reply.hasDraft
                        ? t('components.native-chat.question.answerDraft', 'Use draft as answer')
                        : t('components.native-chat.question.customAnswer', 'Custom answer')}
                  </button>
                  <span aria-hidden className="h-3 w-px bg-foreground/15" />
                  <button type="button" disabled={blocked} onClick={onSkip} className={ACTION}>
                    <SwapLabel
                      active={blocked ? 'sending' : 'skip'}
                      align="center"
                      options={{
                        skip: t('components.native-chat.question.skip', 'Skip'),
                        sending: t('components.native-chat.question.sending', 'Sending…')
                      }}
                    />
                  </button>
                </div>
                <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-1.5">
                  {question.options.map((option, i) => (
                    <NativeChatQuestionOption
                      compact
                      key={i}
                      badge={String(i + 1)}
                      label={option.label}
                      disabled={blocked || reply.answering}
                      selected={selected.includes(i)}
                      onSelect={() => onPick(i, 'pointer')}
                      onEnter={() => onPick(i, 'enter')}
                    />
                  ))}
                </div>
              </div>
            </div>
          </li>
        </ul>
      </div>
    </div>
  )
}
