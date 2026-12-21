import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { Button } from '@/components/ui/button'
import { CONFIRM_LABEL } from './NativeChatQuestionConfirmButton'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { AskPrompt } from '../../../../../shared/native-chat/input/questions/native-chat-ask-types'
import { NativeChatPromptCollapseToggle } from './NativeChatPromptCollapse'

/** The card's accessible name: on a multi-step card, which step it is before the question. */
export function nativeChatQuestionCardLabel(
  t: Translate,
  question: AskPrompt['questions'][number],
  index: number,
  total: number
): string {
  if (total <= 1) {
    return question.question
  }
  return t(
    'components.native-chat.question.questionStepLabel',
    '{{value0}}, {{value1}} of {{value2}}',
    {
      value0: question.question,
      value1: index + 1,
      value2: total
    }
  )
}

export type NativeChatQuestionStep = { answered: boolean }

/** The card's band: what is being asked, where in a multi-step card, and fold/cancel. */
export function NativeChatQuestionCardHeader({
  steps,
  index,
  question,
  disabled,
  cancelDisabled,
  onGoTo,
  onCollapse,
  onCancel,
  onSkip
}: {
  steps: readonly NativeChatQuestionStep[]
  index: number
  question: React.ReactNode
  disabled: boolean
  cancelDisabled: boolean
  onGoTo: (index: number) => void
  onCollapse?: () => void
  /** Without it (nothing to dismiss) there is no ×. */
  onCancel?: () => void
  onSkip?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const total = steps.length
  const current = steps[index]!
  return (
    <div
      data-native-chat-dock-pinned
      // Its icon buttons take the options' focus outline, not the shared ring.
      className="flex min-h-9 shrink-0 flex-wrap items-start gap-1.5 pt-2.5 pr-2.5 pb-1.5 pl-3.5 text-xs text-foreground [&_button:focus-visible]:ring-0 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-foreground/45 [&_button:focus-visible]:outline-solid"
    >
      <BotItemStatusGlyph status="needs_you" className="mt-0.75" />
      {/* The question gets the room it needs: capping it (and fading the overflow) hid the reason it was asked. */}
      <div
        data-native-chat-dock-floor-lines={2}
        className="native-chat-question-card-question min-h-[1lh] min-w-[min(24ch,calc(100%-var(--spacing)*5))] flex-1 overflow-y-auto text-sm font-medium text-foreground scrollbar-sleek"
      >
        <div data-native-chat-dock-content data-testid="native-chat-question-card-title">
          {question}
        </div>
      </div>
      <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1">
        {total > 1 && current.answered ? (
          <Check
            aria-label={t('components.native-chat.question.answered', 'Answered')}
            className="size-3 shrink-0 text-status-success"
            strokeWidth={3}
          />
        ) : null}
        {total > 1 ? (
          <span className="shrink-0 font-medium whitespace-nowrap text-muted-foreground">
            {t('components.native-chat.question.stepOf', '{{value0}} of {{value1}}', {
              value0: index + 1,
              value1: total
            })}
          </span>
        ) : null}
        {total > 1 ? (
          <>
            <StepButton
              label={t('components.native-chat.question.previous', 'Previous question')}
              disabled={disabled || index === 0}
              onClick={() => onGoTo(index - 1)}
            >
              <ChevronLeft />
            </StepButton>
            <StepButton
              label={t('components.native-chat.question.nextQuestion', 'Next question')}
              disabled={disabled || index === total - 1}
              onClick={() => onGoTo(index + 1)}
            >
              <ChevronRight />
            </StepButton>
          </>
        ) : null}
        {onSkip ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            disabled={disabled || cancelDisabled}
            onClick={onSkip}
          >
            {CONFIRM_LABEL.skip()}
          </Button>
        ) : null}
        {onCollapse ? (
          <NativeChatPromptCollapseToggle expanded disabled={disabled} onToggle={onCollapse} />
        ) : null}
        {onCancel ? (
          <Button
            type="button"
            variant="muted-field-icon"
            size="icon-xs"
            onClick={onCancel}
            disabled={cancelDisabled}
            aria-label={t('components.native-chat.question.cancel', 'Cancel')}
          >
            <X />
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function StepButton({
  label,
  disabled,
  onClick,
  children
}: {
  label: string
  disabled: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Button
      type="button"
      variant="muted-field-icon"
      size="icon-xs"
      data-native-chat-question-step
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
