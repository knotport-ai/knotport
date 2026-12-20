import { NATIVE_CHAT_DOCK_COLUMN } from '../pane/dock/native-chat-dock-column'
import { useLayoutEffect, useRef, useState } from 'react'
import { useNativeChatQuestionForm } from './use-native-chat-question-form'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatAsyncChoice } from './NativeChatAsyncChoice'
import { NativeChatQuestionText } from './NativeChatQuestionText'
import { NativeChatQuestionOption } from './NativeChatQuestionOption'
import { CONFIRM_LABEL, NativeChatQuestionConfirmButton } from './NativeChatQuestionConfirmButton'
import {
  NativeChatQuestionCardHeader,
  nativeChatQuestionCardLabel
} from './NativeChatQuestionCardHeader'
import { NativeChatQuestionAnswerField } from './NativeChatQuestionAnswerField'
import { NativeChatQuestionAttachmentChips } from './NativeChatQuestionAttachments'
import type { AskAnswerSelection } from '../../../../../shared/native-chat/input/questions/native-chat-ask-answer'
import { usePromptCardGutter } from './NativeChatPromptCollapse'
import { useNativeChatPromptCardFocus } from './use-native-chat-prompt-card-focus'
import { useNativeChatQuestionAutoAdvance } from './use-native-chat-question-auto-advance'
import { useNativeChatQuestionKeys } from './use-native-chat-question-keys'
import { useNativeChatQuestionStepHeight } from './use-native-chat-question-step-height'
import {
  foldNativeChatQuestionOnEscape,
  confirmNativeChatQuestionOnCardEnter,
  type NativeChatQuestionCardProps
} from './NativeChatQuestionCardParts'
import { useNativeChatDockRefit } from '../pane/dock/use-native-chat-dock-fit'
import {
  askConfirmAction,
  askQuestionShowsPreviews,
  askConfirmLabel,
  askUnansweredRequired,
  toggleAskOption
} from '../../../../../shared/native-chat/input/questions/native-chat-ask-card-rules'

export type { NativeChatQuestionCardProps } from './NativeChatQuestionCardParts'

/** Single-select advances after a pick; multi-select confirms explicitly, and multi-question prompts retain earlier answers. */
export function NativeChatQuestionCard({
  prompt,
  stacked = false,
  isSubmitting = false,
  isCancelling = false,
  onAnswer,
  composerScope,
  allowOther = true,
  freeTextInputs,
  onCancel,
  requiresEveryAnswer = false,
  onCollapse,
  shouldFocus = false,
  answerInputRef,
  look,
  draft,
  memoryKey,
  joinedAbove = null,
  attachments
}: NativeChatQuestionCardProps): React.JSX.Element {
  const t = useTranslate()
  const gutter = usePromptCardGutter()
  const cardRef = useRef<HTMLDivElement>(null)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const blocked = isSubmitting || isCancelling
  // An upload still on its way holds the answer, as it holds a message.
  const waitsOnFiles = attachments?.pending === true
  const autoAdvance = useNativeChatQuestionAutoAdvance(blocked)
  const form = useNativeChatQuestionForm({
    prompt,
    freeTextInputs,
    draft,
    memoryKey,
    cancelPendingPick: autoAdvance.cancel
  })
  const { index, setIndex, selections, setSelections, otherText } = form
  useNativeChatPromptCardFocus(cardRef, shouldFocus, index)
  useNativeChatQuestionStepHeight(surfaceRef, index)
  // Holds a sent answer until the next commit, which carries the caller's own pending state;
  // after it, isSubmitting decides, so a refused, thrown or failed send leaves the card retryable.
  const latchRef = useRef(false)
  const blockedRef = useRef(blocked)
  const [attempt, setAttempt] = useState(0)
  useLayoutEffect(() => {
    latchRef.current = false
  }, [attempt])
  useLayoutEffect(() => {
    blockedRef.current = blocked || waitsOnFiles
  }, [blocked, waitsOnFiles])
  useNativeChatDockRefit(cardRef, true, [index, attachments?.list(index).length ?? 0])

  const total = prompt.questions.length
  const isLast = index === total - 1
  const q = prompt.questions[index]!
  const questionAllowsOther = Array.isArray(allowOther) ? (allowOther[index] ?? false) : allowOther
  const freeTextInput = freeTextInputs?.[index]
  // Files ride the typed answer, unless the agent checks that text against a type.
  const takesFiles = questionAllowsOther && !freeTextInput?.typedValue
  useLayoutEffect(
    () => attachments?.setQuestion(index, takesFiles),
    [attachments, index, takesFiles]
  )
  const showsPreviews = askQuestionShowsPreviews(q)
  const attachedPaths = (qi: number): string[] =>
    (attachments?.list(qi) ?? []).flatMap(({ path }) => (path ? [path] : []))

  // By picked option, not label: a provider may offer a choice whose label is empty.
  // A file alone answers the question, through its typed answer.
  const answeredAt = (qi: number, sel = selections, oth = otherText): boolean =>
    form.pickedOptions(qi, sel).length > 0 ||
    form.typedAnswerChosen(qi, sel, oth) ||
    attachedPaths(qi).length > 0
  const currentAnswered = answeredAt(index)
  const anyAnswered = prompt.questions.some((_, i) => answeredAt(i))
  // With nothing to dismiss (an item's ask), only a whole answer goes: Submit waits for every step.
  const nothingToSend = !onCancel && isLast && prompt.questions.some((_, i) => !answeredAt(i))
  const waitsForAnswer = q.required === true && !currentAnswered
  const unansweredRequired = askUnansweredRequired(prompt.questions, (i) => answeredAt(i))
  const confirmLabel = askConfirmLabel(
    currentAnswered || waitsForAnswer,
    isLast,
    anyAnswered || nothingToSend,
    unansweredRequired !== -1 && unansweredRequired !== index
  )
  const confirmBlocked = askConfirmAction({ isLast, anyAnswered, waitsForAnswer }) === 'stay'
  // A caller that needs every answer sends Submit to the open step instead of skipping it.
  const canSkipSteps = !nothingToSend && !requiresEveryAnswer && !waitsForAnswer
  const skipAndSubmit = confirmLabel === 'submit' && !currentAnswered && total > 1 && canSkipSteps
  const outlinedConfirm =
    skipAndSubmit || nothingToSend || (requiresEveryAnswer && !currentAnswered)
  const inlineSkip = !questionAllowsOther && confirmLabel === 'skip'
  const plainSingleChoice = !q.required && !questionAllowsOther && !q.multiSelect && !showsPreviews
  const showFooter = !inlineSkip && !(total === 1 && onCancel && plainSingleChoice)
  const currentTypedAnswerChosen = form.typedAnswerChosen(index)

  const submitAll = (sel: number[][], oth: string[]): void => {
    if (latchRef.current || blockedRef.current) {
      return
    }
    const resolved: AskAnswerSelection[] = prompt.questions.map((_, i) => ({
      indices: form.pickedOptions(i, sel),
      other: form.typedAnswerChosen(i, sel, oth) ? form.typedText(i, oth) : '',
      attachments: attachments?.sentPaths(i)
    }))
    const answeredSteps = resolved.map(
      (s, i) => s.indices.length > 0 || !!s.other || !!s.attachments?.length || form.acceptsEmpty(i)
    )
    // With nothing to dismiss, or a caller that needs every answer, only a whole answer goes, from
    // any path (pick, Enter, Submit): an empty step is shown instead.
    const firstEmpty = onCancel && !requiresEveryAnswer ? -1 : answeredSteps.indexOf(false)
    if (firstEmpty !== -1) {
      setIndex(firstEmpty)
    } else if (answeredSteps.some(Boolean)) {
      latchRef.current = true
      // Queued before onAnswer, so even a throwing send commits and releases the latch.
      setAttempt((value) => value + 1)
      onAnswer(resolved)
    }
  }

  // Submit from an explicit snapshot so the latest pick cannot be lost to asynchronous state updates.
  const advanceOrSubmit = (sel: number[][], oth: string[]): void => {
    if (isLast) {
      const unanswered = askUnansweredRequired(prompt.questions, (i) => answeredAt(i, sel, oth))
      if (unanswered === -1) {
        submitAll(sel, oth)
      } else {
        setIndex(unanswered)
      }
    } else {
      setIndex((i) => Math.min(i + 1, total - 1))
    }
  }

  // Briefly show a single-select pick before advancing; clicking it again retracts it, while Enter on
  // the chosen row confirms. With previews, a pick stays put and a digit only focuses its row.
  const pickOption = (
    optionIndex: number,
    via: 'pointer' | 'digit' | 'enter' = 'pointer'
  ): void => {
    if (blocked) {
      return
    }
    const cur = selections[index] ?? []
    // Focus first, so Enter after any digit acts on the row that digit named.
    if (showsPreviews && via === 'digit') {
      cardRef.current
        ?.querySelectorAll<HTMLButtonElement>('button[data-native-chat-question-option]')
        [optionIndex]?.focus()
    }
    // Enter on a chosen single-select row does what the footer says (Next/Submit), never deselects.
    if (cur.includes(optionIndex) && (showsPreviews || (via === 'enter' && !q.multiSelect))) {
      if (via === 'enter') {
        confirm(true)
      }
      return
    }
    const picked = !cur.includes(optionIndex)
    const chosen = toggleAskOption(cur, optionIndex, q.multiSelect)
    const next = selections.map((s, i) => (i === index ? chosen : s))
    setSelections(next)
    autoAdvance.cancel()
    if (picked && !q.multiSelect && !showsPreviews) {
      autoAdvance.schedule(() => advanceOrSubmit(next, otherText))
    }
  }

  const confirm = (fromKeyboard = false): void => {
    autoAdvance.cancel()
    if (blocked) {
      return
    }
    const action = askConfirmAction({ isLast, anyAnswered, fromKeyboard, waitsForAnswer })
    if (action === 'proceed') {
      advanceOrSubmit(selections, otherText)
    } else if (action === 'cancel') {
      onCancel?.()
    }
  }

  // Leaving the question by any other route drops a pending auto-advance.
  const goTo = (questionIndex: number): void => {
    autoAdvance.cancel()
    setIndex(Math.max(0, Math.min(questionIndex, total - 1)))
  }
  // Typed-only, multi-step, tool, and item forms keep their own answer fields.
  const compact = composerScope && onCancel && !otherText[0]
  useNativeChatQuestionKeys(
    cardRef,
    !blocked && (compact ? 'card' : shouldFocus),
    q.options.length,
    pickOption,
    (delta) => {
      const next = index + delta
      if (next < 0 || next >= total) {
        return false
      }
      goTo(next)
      return true
    }
  )
  const cancel = onCancel
    ? (): void => {
        autoAdvance.cancel()
        onCancel()
      }
    : undefined
  const collapse = onCollapse
    ? (): void => {
        autoAdvance.cancel()
        onCollapse()
      }
    : undefined

  if (compact && cancel) {
    return (
      <NativeChatAsyncChoice
        cardRef={cardRef}
        question={q}
        selected={selections[index] ?? []}
        blocked={blocked}
        composerScope={composerScope}
        onSkip={cancel}
        onPick={pickOption}
        onReview={() => {
          autoAdvance.cancel()
          if (currentAnswered) {
            setSelections([[]])
          }
        }}
      />
    )
  }

  return (
    <div
      ref={cardRef}
      data-native-chat-prompt-card-focus={shouldFocus || undefined}
      data-native-chat-question-card
      data-native-chat-composer-scope={attachments?.dropScope}
      // How many choices its digit keys pick, for a surface that sends other typing elsewhere.
      data-native-chat-question-options={q.options.length}
      role="group"
      aria-label={nativeChatQuestionCardLabel(t, q, index, total)}
      tabIndex={-1}
      // The card opens focused but must not look picked or ringed; options draw their own focus.
      className={cn(
        'flex min-h-0 shrink flex-col bg-chat-pane pt-2 pb-4 outline-none [[data-native-chat-dock-fit~=dock]_[data-native-chat-dock]_&]:shrink-0',
        stacked && 'pb-0 [&_[data-native-chat-question-option]]:py-1',
        gutter,
        look?.frameClassName
      )}
      aria-busy={isSubmitting}
      onKeyDown={(event) => {
        if (!confirmNativeChatQuestionOnCardEnter(event, currentAnswered, () => confirm(true))) {
          foldNativeChatQuestionOnEscape(event, isSubmitting ? undefined : collapse)
        }
      }}
    >
      <div
        className={cn(
          NATIVE_CHAT_DOCK_COLUMN,
          'flex min-h-0 flex-col',
          joinedAbove !== null && 'rounded-[22px] shadow-sm'
        )}
      >
        {joinedAbove}
        <div
          ref={surfaceRef}
          data-native-chat-dock-clip
          className={cn(
            'native-chat-question-card-surface scrollbar-sleek relative z-[1] flex min-h-0 flex-col overflow-y-auto rounded-[22px] bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))]',
            joinedAbove !== null ? 'rounded-t-none' : 'shadow-sm',
            stacked && 'rounded-2xl bg-foreground/[0.035] bg-none shadow-none',
            look?.surfaceClassName
          )}
        >
          <NativeChatQuestionCardHeader
            steps={prompt.questions.map((_, i) => ({ answered: answeredAt(i) }))}
            index={index}
            question={
              look?.renderQuestion ? (
                look.renderQuestion(q.question)
              ) : (
                <NativeChatQuestionText
                  content={q.question}
                  className="break-words [overflow-wrap:anywhere] [&_p]:my-0 [&_p+p]:mt-2"
                />
              )
            }
            disabled={isSubmitting}
            cancelDisabled={isCancelling}
            onGoTo={goTo}
            onCollapse={collapse}
            onCancel={cancel}
            onSkip={inlineSkip ? () => confirm() : undefined}
          />
          {look?.header}
          <div
            data-native-chat-dock-unsqueezed
            // Short of room, the whole card scrolls together so its question and actions stay reachable.
            className="native-chat-question-card-body flex min-h-0 shrink-0 flex-col overflow-visible"
          >
            {q.options.length > 0 ? (
              // Padded so each tile's outside focus outline clears the scroll clip.
              <div
                // The fit keeps option 1 whole before it lets the options shrink further.
                data-native-chat-dock-floor-first-item
                className="native-chat-question-card-options min-h-0 shrink-0 overflow-visible px-2.5 pb-2"
              >
                <div data-native-chat-dock-content className="flex flex-col gap-0.5">
                  {q.options.map((opt, i) => (
                    <NativeChatQuestionOption
                      key={`${i}:${opt.label}`}
                      badge={String(i + 1)}
                      label={opt.label}
                      description={opt.description}
                      preview={opt.preview}
                      selected={(selections[index] ?? []).includes(i)}
                      disabled={isSubmitting}
                      onSelect={() => pickOption(i)}
                      onEnter={() => pickOption(i, 'enter')}
                    />
                  ))}
                </div>
              </div>
            ) : null}
            {questionAllowsOther ? (
              <NativeChatQuestionAnswerField
                compact={stacked && q.options.length > 0}
                step={index}
                multiline={freeTextInput?.multiline === true}
                value={otherText[index] ?? ''}
                chosen={currentTypedAnswerChosen}
                disabled={isSubmitting}
                takesFocus={q.options.length === 0}
                placeholder={freeTextInput?.placeholder}
                inputRef={answerInputRef}
                onChange={(value) => form.setOther(index, value)}
                onPointerChoose={() => {
                  autoAdvance.cancel()
                  if ((otherText[index] ?? '').trim().length > 0) {
                    form.chooseTypedAnswer(index)
                  }
                }}
                onEnter={() => confirm(true)}
                attach={takesFiles ? attachments : undefined}
                onAttachStart={autoAdvance.cancel}
              />
            ) : null}
            {attachments && takesFiles ? (
              <NativeChatQuestionAttachmentChips
                className="mx-3.5 mt-2.5"
                files={attachments.list(index)}
                hostEnvironmentId={attachments.hostEnvironmentId}
                onRemove={isSubmitting ? undefined : attachments.remove}
              />
            ) : null}
          </div>
          {showFooter ? (
            <div
              data-native-chat-dock-pinned
              className="native-chat-question-card-footer relative flex shrink-0 items-center justify-end gap-2 px-3.5 pt-1.5 pb-2.5"
            >
              {index > 0 ? (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => goTo(index - 1)}
                  className="inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-[length:calc(var(--chat-ui-size,var(--text-sm))*13/14)] font-semibold text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground/45 disabled:opacity-50"
                >
                  {t('components.native-chat.question.back', 'Back')}
                </button>
              ) : null}
              <NativeChatQuestionConfirmButton
                label={
                  isSubmitting
                    ? t('components.native-chat.question.sending', 'Sending…')
                    : skipAndSubmit
                      ? t('components.native-chat.question.skipAndSubmit', 'Skip and submit')
                      : CONFIRM_LABEL[confirmLabel]()
                }
                answered={confirmLabel !== 'skip' && !outlinedConfirm}
                enterHint={
                  currentAnswered && !isSubmitting && !q.multiSelect && !freeTextInput?.multiline
                }
                disabled={blocked || waitsOnFiles || nothingToSend || confirmBlocked}
                onConfirm={() => confirm()}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
