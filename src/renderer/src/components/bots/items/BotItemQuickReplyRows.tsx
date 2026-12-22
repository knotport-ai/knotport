// An open question's answers: one row per quick reply, the recommended one first, starred, on the
// card's surface, then an Other… field. Keys 1–n pick a row and n+1 goes to the field while
// the item's pane has focus outside any text field; Enter in an empty field picks the recommended reply.
// A pick-several question (`multi`) renders checkboxes and toggles rows on click or key 1–n until
// Send/Next (or Enter in Other…) submits every checked option and any typed text as one reply.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Check, CheckCheck, Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { botItemPicksText, type BotItemQuickReply } from '../../../../../shared/bots/bot-item-ask'
import { BOT_ITEM_CHOICES_ATTRIBUTE } from './bot-item-comment-typing'
import { BotItemDismissButton } from './BotItemDismissButton'

const EMPTY_CHECKS: ReadonlySet<string> = new Set()

const ROW =
  'flex min-h-[34px] w-full items-center gap-2 rounded-md px-2 text-left text-[13px] leading-[19px]'

/** An open question's rows: a soft borderless well inside the elevated card, under the question. */
export const BOT_ITEM_OPEN_QUESTION_BLOCK =
  'rounded-lg border-0 bg-muted/55 p-1.5 in-data-[item-activity-tone=owner-action]:bg-foreground/5 dark:bg-background/45 dark:in-data-[item-activity-tone=owner-action]:bg-background/35'

/** The open question's words, flush with the body above its rows. */
export const BOT_ITEM_OPEN_QUESTION_TEXT = 'mb-1.5 font-semibold [&_p]:font-semibold'

function Key({ label }: { label: string }): React.JSX.Element {
  return (
    <ShortcutKeyCombo
      keys={[label]}
      size="compact"
      className="shrink-0"
      keyCapClassName="min-w-4.5 in-data-[item-activity-tone=owner-action]:text-foreground/75"
    />
  )
}

/** Recommended first; the others keep the agent's order. */
function orderedReplies(replies: readonly BotItemQuickReply[]): BotItemQuickReply[] {
  return [...replies.filter((reply) => reply.recommended), ...replies.filter((r) => !r.recommended)]
}

export function BotItemQuickReplyRows({
  question,
  quickReplies,
  multi = false,
  onPick,
  multiAction = 'send',
  checked: heldChecks,
  onCheckedChange,
  onOther,
  onAnswerInBox,
  onDismiss,
  current,
  other: draft,
  onOtherChange,
  rowsRef
}: {
  question: string
  quickReplies: readonly BotItemQuickReply[]
  /** The agent asked for several picks (`--multi`): rows toggle checkboxes until submitted together. */
  multi?: boolean
  /** `edit`: Alt- or Shift-click, the reply's words into the comment box to add to first. */
  onPick: (reply: BotItemQuickReply, edit: boolean) => void
  /** Action button shown below multi-select rows; `'none'` when a parent footer already owns Send. */
  multiAction?: 'send' | 'next' | 'none'
  /** Controlled checked labels, when the parent owns them (e.g. footer Send in multi-question asks). */
  checked?: ReadonlySet<string>
  onCheckedChange?: (update: (previous: ReadonlySet<string>) => ReadonlySet<string>) => void
  onOther: (words: string) => void
  /** Answer in the comment box instead, which can attach files: it names this question again. The
   *  only way for a question with no replies; Shift- or Alt-Enter in Other… otherwise. */
  onAnswerInBox: (words: string) => void
  /** Ends the whole ask unanswered; absent where the bot's host has no Dismiss. */
  onDismiss?: () => void
  /** The reply picked before, on a line reopened to change it. */
  current?: string
  /** The Other… field's words, when the caller keeps them across its own changes. */
  other?: string
  onOtherChange?: (words: string) => void
  rowsRef?: React.RefObject<HTMLDivElement | null>
}): React.JSX.Element {
  const t = useTranslate()
  const [ownOther, setOwnOther] = useState('')
  const [ownChecked, setOwnChecked] = useState<ReadonlySet<string>>(EMPTY_CHECKS)
  const checked = heldChecks ?? ownChecked
  const setChecked = onCheckedChange ?? setOwnChecked
  const other = draft ?? ownOther
  const setOther = onOtherChange ?? setOwnOther
  const ownRows = useRef<HTMLDivElement | null>(null)
  const rows = rowsRef ?? ownRows
  const field = useRef<HTMLInputElement | null>(null)
  const replies = orderedReplies(quickReplies)
  const accept = replies.find((reply) => reply.effect === 'accept')
  const recommended = replies.find((reply) => reply.recommended) ?? null
  const suggested = t('bots.items.ask.suggested', 'Suggested')
  const otherKey = replies.length + 1
  const canSubmitMulti = checked.size > 0 || other.trim().length > 0

  const multiAnswer = (extra?: string): string => {
    const selected = extra && !checked.has(extra) ? new Set([...checked, extra]) : checked
    return botItemPicksText(quickReplies, selected, other)
  }

  const clearUncontrolled = (): void => {
    if (!onOtherChange) {
      setOwnOther('')
    }
    if (multi && !onCheckedChange) {
      setOwnChecked(EMPTY_CHECKS)
    }
  }

  const pick = (reply: BotItemQuickReply): void => {
    if (!multi) {
      onPick(reply, false)
      return
    }
    setChecked((previous) => {
      const next = new Set(previous)
      if (next.has(reply.label)) {
        next.delete(reply.label)
      } else {
        next.add(reply.label)
      }
      return next
    })
  }

  const submitMulti = (): void => {
    const answer = multiAnswer()
    if (!answer) {
      return
    }
    clearUncontrolled()
    onOther(answer)
  }

  const sendToBox = (extra?: string): void => {
    const answer = multi ? multiAnswer(extra) : other.trim()
    clearUncontrolled()
    onAnswerInBox(answer)
  }

  const sendOther = (): void => {
    if (multi) {
      submitMulti()
      return
    }
    const words = other.trim()
    if (words) {
      // A controlled field is cleared by its owner once the answer is taken.
      clearUncontrolled()
      onOther(words)
    } else if (recommended) {
      pick(recommended)
    }
  }

  const onPaneKey = useEffectEvent((event: KeyboardEvent): void => {
    const node = rows.current
    if (
      accept ||
      !node ||
      // Never answer from inside review text. Outside review and reply groups,
      // the first open question retains the pane shortcut.
      (event.target instanceof Element &&
        event.target.closest(`[${BOT_ITEM_CHOICES_ATTRIBUTE}], [data-bot-item-decision-details]`) &&
        !node.contains(event.target)) ||
      event.defaultPrevented ||
      event.repeat ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      isImeOwnedKeyboardEvent(event) ||
      isEditableTarget(event.target) ||
      !/^[1-9]$/.test(event.key) ||
      // Offline, the pane's fieldset disables every control here.
      node.closest('fieldset')?.disabled
    ) {
      return
    }
    const index = Number(event.key) - 1
    if (index < replies.length) {
      event.preventDefault()
      pick(replies[index]!)
    } else if (index === replies.length) {
      // Prevented, or the digit lands in the field it just focused.
      event.preventDefault()
      if (replies.length === 0) {
        onAnswerInBox('')
      } else {
        field.current?.focus()
      }
    }
  })
  useEffect(() => {
    const node = rows.current
    // Outside an item's pane (a demo), only keys from inside the rows count.
    const scope = node?.closest<HTMLElement>('[data-bot-item-pane]') ?? node
    if (!scope) {
      return
    }
    const listener = (event: KeyboardEvent): void => onPaneKey(event)
    scope.addEventListener('keydown', listener)
    return () => scope.removeEventListener('keydown', listener)
  }, [rows])

  if (accept) {
    return (
      <div
        role="group"
        aria-label={question}
        {...{ [BOT_ITEM_CHOICES_ATTRIBUTE]: '' }}
        className="flex flex-col gap-1"
      >
        <button
          type="button"
          data-reply-effect="accept"
          title={t('bots.items.ask.acceptDetail', 'Closes the item as your acceptance.')}
          className={cn(
            ROW,
            'min-h-[36px] bg-background px-2.5 font-medium text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.08)] outline-none transition-colors hover:bg-background/90 focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-foreground/[0.12] dark:shadow-[0_1px_2px_rgba(0,0,0,0.32)] dark:hover:bg-foreground/[0.17]'
          )}
          onClick={() => onPick(accept, false)}
        >
          <CheckCheck aria-hidden className="size-4 shrink-0 text-theme-accent" />
          {t('bots.items.ask.accept', 'Accept and mark done')}
        </button>
        <div className="flex items-center gap-1 pr-1">
          <button
            type="button"
            title={t(
              'bots.items.ask.changesBelowHint',
              'Write what to change in the reply box below'
            )}
            className={cn(
              ROW,
              'min-h-[30px] w-auto min-w-0 flex-1 px-2.5 text-[12px] leading-[17px] text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 in-data-[item-activity-tone=owner-action]:text-foreground/65 in-data-[item-activity-tone=owner-action]:hover:text-foreground'
            )}
            onClick={() => onAnswerInBox('')}
          >
            {t('bots.items.ask.changesBelow', 'Request changes…')}
          </button>
          {onDismiss ? <BotItemDismissButton onDismiss={onDismiss} /> : null}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={rows}
      {...{ [BOT_ITEM_CHOICES_ATTRIBUTE]: otherKey }}
      role="group"
      aria-label={question}
      className="flex flex-col"
    >
      {replies.map((reply, index) => {
        const on = multi ? checked.has(reply.label) : reply.label === current
        const { label: words, detail } = reply
        return (
          <button
            key={reply.label}
            type="button"
            aria-pressed={multi || current !== undefined ? on : undefined}
            data-reply-effect={reply.effect}
            title={detail ? `${words}\n${detail}` : words}
            className={cn(
              ROW,
              'outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              // The suggested row lifts cleanly off the recessed choice block without a hard border.
              reply.recommended
                ? 'bg-background shadow-[0_1px_1px_rgba(15,23,42,0.05)] hover:bg-background/85 dark:bg-muted/75 dark:hover:bg-muted'
                : multi && on
                  ? 'bg-foreground/[0.06] hover:bg-foreground/[0.08] dark:bg-foreground/[0.08] dark:hover:bg-foreground/[0.11]'
                  : 'hover:bg-foreground/5'
            )}
            onClick={(event) => {
              if (event.altKey || event.shiftKey) {
                if (multi) {
                  sendToBox(reply.label)
                } else {
                  onPick(reply, true)
                }
              } else {
                pick(reply)
              }
            }}
          >
            <Key label={String(index + 1)} />
            {multi ? (
              <span
                aria-hidden
                className={cn(
                  'flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border',
                  on
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-muted-foreground/45 bg-background dark:border-muted-foreground/60'
                )}
              >
                {on ? <Check className="size-2.5" strokeWidth={3} /> : null}
              </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate text-foreground">{words}</span>
            {reply.recommended ? (
              <span title={suggested} className="flex flex-none">
                <Star
                  role="img"
                  aria-label={suggested}
                  className="size-3.5 fill-current text-theme-accent"
                />
              </span>
            ) : null}
            {!multi && on ? (
              <Check aria-hidden className="size-3.5 shrink-0 text-theme-accent" />
            ) : null}
          </button>
        )
      })}
      {replies.length === 0 ? (
        // No replies: the comment box is the answer field, as it takes files too.
        <div className="flex items-center gap-1 pr-1">
          <button
            type="button"
            className={cn(
              ROW,
              'w-auto min-w-0 flex-1 text-muted-foreground outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 in-data-[item-activity-tone=owner-action]:text-foreground/75'
            )}
            onClick={() => onAnswerInBox('')}
          >
            <Key label={String(otherKey)} />
            <span className="min-w-0 flex-1 truncate">
              {t('bots.items.ask.yourAnswer', 'Your answer…')}
            </span>
          </button>
          {onDismiss ? <BotItemDismissButton onDismiss={onDismiss} /> : null}
        </div>
      ) : (
        <>
          {/* Clicking anywhere on the row types into it, as on a field. */}
          <div
            className={cn(ROW, 'cursor-text focus-within:bg-foreground/5 hover:bg-foreground/5')}
            onPointerDown={(event) => {
              if (event.target !== field.current) {
                event.preventDefault()
                field.current?.focus()
              }
            }}
          >
            <Key label={String(otherKey)} />
            <input
              ref={field}
              value={other}
              aria-label={t('bots.items.ask.otherLabel', 'Other answer')}
              title={t(
                'bots.items.ask.otherToBox',
                'Shift+Enter answers in the comment box, to attach files'
              )}
              placeholder={t('bots.items.ask.other', 'Other…')}
              className="h-[34px] min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground in-data-[item-activity-tone=owner-action]:placeholder:text-foreground/75"
              onChange={(event) => setOther(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || isImeOwnedKeyboardEvent(event)) {
                  return
                }
                event.preventDefault()
                if (event.shiftKey || event.altKey) {
                  // The words go after the box's own draft, which stays.
                  sendToBox()
                } else {
                  sendOther()
                }
              }}
            />
            {!multi && other.trim() ? (
              <button
                type="button"
                aria-label={t('bots.items.ask.sendOther', 'Send answer')}
                className="shrink-0 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={sendOther}
              >
                <Key label="↵" />
              </button>
            ) : null}
            {onDismiss ? <BotItemDismissButton onDismiss={onDismiss} className="-mr-1" /> : null}
          </div>
          {multi && multiAction !== 'none' ? (
            <div className="mt-2 flex justify-end">
              <Button
                type="button"
                size="sm"
                variant={multiAction === 'next' ? 'outline' : 'default'}
                className="shrink-0"
                disabled={!canSubmitMulti}
                onClick={submitMulti}
              >
                {multiAction === 'next'
                  ? t('components.native-chat.question.next', 'Next')
                  : t('bots.items.ask.send', 'Send')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
