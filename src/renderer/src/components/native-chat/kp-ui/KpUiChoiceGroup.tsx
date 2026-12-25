import { useId } from 'react'
import { Check } from 'lucide-react'
import { RadioGroup, RadioGroupItemSlot } from '@/components/ui/radio-group'
import { cn } from '@/lib/class-names'
import { KP_UI_CHOICE_VARIANTS } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import {
  pickedKpUiChoices,
  readKpUiChoices,
  type KpUiChoice
} from '../../../../../shared/kp-ui/document/kp-ui-choices'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  readKpUiChoice,
  readKpUiFlag,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import type { KpUiValue } from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import { useKpUiBlockScope, useKpUiCell } from './kp-ui-block-context'

type Variant = (typeof KP_UI_CHOICE_VARIANTS)[number]

const GROUPS: Record<Variant, string> = {
  cards: 'grid grid-cols-1 gap-2 @sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]',
  list: 'grid grid-cols-1 gap-1',
  segmented: 'flex w-fit max-w-full flex-wrap gap-0.5 rounded-[10px] bg-foreground/6 p-[3px]',
  pills: 'flex min-w-0 flex-wrap gap-1.5'
}
const CHOICES: Record<Variant, string> = {
  cards: 'gap-2 rounded-xl px-3.5 py-2.5',
  list: 'gap-2.5 rounded-lg px-3 py-1.5',
  segmented: 'min-h-6.5 gap-1.5 rounded-[7px] px-3 text-xs font-medium',
  pills: 'min-h-6.5 gap-1.5 rounded-full px-3 text-xs'
}

/** What a picked choice stands on: a raised thumb, solid ink, or a wash of the accent. */
const PICKED: Record<Variant, string> = {
  cards: 'bg-(--kp-wash-strong) text-theme-accent-ink',
  list: 'bg-(--kp-wash-strong) text-theme-accent-ink',
  segmented: 'bg-(--kp-thumb) text-chat-foreground-strong shadow-xs',
  pills: 'bg-chat-foreground-strong text-chat-canvas'
}
const UNPICKED: Record<Variant, string> = {
  cards: 'bg-foreground/4 enabled:hover:bg-foreground/8',
  list: 'enabled:hover:bg-foreground/6',
  segmented: 'text-chat-foreground-faint enabled:hover:text-chat-foreground',
  pills: 'bg-foreground/6 enabled:hover:bg-foreground/10'
}

function ChoiceFace({
  choice: { label, hint, badge },
  variant,
  picked
}: {
  choice: KpUiChoice
  variant: Variant
  picked: boolean
}): React.JSX.Element {
  if (variant === 'segmented' || variant === 'pills') {
    return (
      <>
        <span className="truncate">{label}</span>
        {hint ? <span className="tabular-nums opacity-60">{hint}</span> : null}
      </>
    )
  }
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{label}</span>
          {badge ? (
            <span
              className={cn(
                'rounded-md px-1.5 py-px text-2xs leading-4 font-medium',
                picked ? 'bg-theme-accent/14' : 'bg-foreground/6 text-chat-foreground-faint'
              )}
            >
              {badge}
            </span>
          ) : null}
        </span>
        {hint ? (
          <span
            className={cn(
              'text-xs tabular-nums',
              picked ? 'opacity-85' : 'text-chat-foreground-faint'
            )}
          >
            {hint}
          </span>
        ) : null}
      </span>
      <Check
        aria-hidden
        className={cn('mt-0.5 size-3.5 shrink-0 self-start', !picked && 'invisible')}
      />
    </>
  )
}

/** A cell that holds a number or a yes keeps holding one, so what reads it still works. */
export function keepKpUiCellKind(next: string, current: KpUiValue): KpUiValue {
  if (typeof current === 'number' && Number.isFinite(Number(next))) {
    return Number(next)
  }
  return typeof current === 'boolean' && (next === 'true' || next === 'false')
    ? next === 'true'
    : next
}

export function KpUiChoiceGroup({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words, decision } = useKpUiBlockScope()
  const [value, setValue] = useKpUiCell(node)
  const labelId = useId()
  const multiple = readKpUiFlag(node, 'multiple', scope)
  const variant = readKpUiChoice(node, 'variant', KP_UI_CHOICE_VARIANTS, scope)
  const label = readKpUiText(node, 'label', scope, words)
  const choices = readKpUiChoices(node, scope, words)
  const picked = pickedKpUiChoices(value, multiple)
  const disabled = decision !== null
  const compact = variant === 'segmented' || variant === 'pills'
  const labelledBy = label ? labelId : undefined

  const choiceButton = (choice: KpUiChoice) => {
    const chosen = picked.includes(choice.value)
    return {
      disabled,
      className: cn(
        'flex min-w-0 cursor-pointer items-center text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default',
        CHOICES[variant],
        chosen ? PICKED[variant] : [UNPICKED[variant], disabled && 'text-chat-foreground-faint']
      ),
      children: <ChoiceFace choice={choice} variant={variant} picked={chosen} />
    }
  }

  return (
    <div data-kp-ui="ChoiceGroup" className="flex min-w-0 flex-col gap-2">
      {label ? (
        <span
          id={labelId}
          className={cn(
            '[overflow-wrap:anywhere]',
            compact ? 'text-xs text-chat-foreground-faint' : 'font-medium'
          )}
        >
          {label}
        </span>
      ) : null}
      {multiple ? (
        <div role="group" aria-labelledby={labelledBy} className={GROUPS[variant]}>
          {choices.map((choice) => {
            const chosen = picked.includes(choice.value)
            return (
              <button
                key={choice.value}
                type="button"
                role="checkbox"
                aria-checked={chosen}
                onClick={() =>
                  setValue(
                    chosen
                      ? picked.filter((entry) => entry !== choice.value)
                      : [...picked, choice.value]
                  )
                }
                {...choiceButton(choice)}
              />
            )
          })}
        </div>
      ) : (
        <RadioGroup
          layout="rows"
          aria-labelledby={labelledBy}
          value={picked[0] ?? ''}
          disabled={disabled}
          onValueChange={(next) => setValue(keepKpUiCellKind(next, value))}
        >
          <div className={GROUPS[variant]}>
            {choices.map((choice) => (
              <RadioGroupItemSlot key={choice.value} value={choice.value}>
                <button type="button" {...choiceButton(choice)} />
              </RadioGroupItemSlot>
            ))}
          </div>
        </RadioGroup>
      )}
    </div>
  )
}
