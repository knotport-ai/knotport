import { useId, useState } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import { KP_UI_INPUT_TYPES } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  kpUiBoundCell,
  readKpUiChoice,
  readKpUiFinite,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { printKpUiValue } from '../../../../../shared/kp-ui/expression/kp-ui-text-parts'
import { KP_UI_LIMITS } from '../../../../../shared/kp-ui/kp-ui-limits'
import { useKpUiBlockScope, useKpUiCell } from './kp-ui-block-context'
import { KpUiControlLabel } from './KpUiControlLabel'

/** A number as typed, `1,250.5` included; null for anything that is not one. */
function readTyped(text: string): number | null {
  const trimmed = text.replaceAll(',', '').trim()
  const value = trimmed === '' || trimmed === '-' ? Number.NaN : Number(trimmed)
  return Number.isFinite(value) ? value : null
}

/** The digits of a step, so 0.1 + 0.2 shows as 0.3. */
function decimalsOf(step: number): number {
  const [, fraction = ''] = String(step).split('.')
  return Math.min(6, fraction.length)
}

/** A field for words or for a number, which the cell then holds as a number. */
export function KpUiInput({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words, decision } = useKpUiBlockScope()
  const [value, setValue] = useKpUiCell(node)
  const [draft, setDraft] = useState<string | null>(null)
  const id = useId()
  const numeric = readKpUiChoice(node, 'type', KP_UI_INPUT_TYPES, scope) === 'number'
  const label = readKpUiText(node, 'label', scope, words)
  const unit = readKpUiText(node, 'unit', scope, words)
  const placeholder = readKpUiText(node, 'placeholder', scope, words) ?? undefined
  const min = readKpUiFinite(node, 'min', scope)
  const max = readKpUiFinite(node, 'max', scope)
  const step = Math.abs(readKpUiFinite(node, 'step', scope) ?? 1) || 1
  const clamp = (number: number): number =>
    Math.min(max ?? Infinity, Math.max(min ?? -Infinity, number))
  const shown =
    draft ??
    (value === null
      ? ''
      : numeric && typeof value === 'number'
        ? String(value)
        : printKpUiValue(value, words))
  const nudge = (by: number): void => {
    const start = typeof value === 'number' ? value : (min ?? 0)
    const next = clamp(Number((start + by * step).toFixed(decimalsOf(step))))
    setDraft(null)
    setValue(next)
  }
  return (
    <div data-kp-ui="Input" className="flex min-w-32 flex-1 flex-col gap-1.5">
      {label ? <KpUiControlLabel htmlFor={id} label={label} /> : null}
      {/* Digits keep one width on the field around the input, which inherits them. */}
      <div
        className={cn(
          'flex items-baseline gap-1.5 rounded-lg bg-foreground/6 px-3 focus-within:ring-2 focus-within:ring-ring',
          numeric && 'tabular-nums'
        )}
      >
        <Input
          id={id}
          surface="embedded"
          value={shown}
          placeholder={placeholder}
          inputMode={numeric ? 'decimal' : undefined}
          maxLength={KP_UI_LIMITS.stringChars}
          readOnly={decision !== null}
          aria-label={label ? undefined : (placeholder ?? kpUiBoundCell(node) ?? undefined)}
          className="min-w-0 flex-1"
          onChange={(event) => {
            const text = event.target.value
            if (!numeric) {
              setValue(text)
              return
            }
            setDraft(text)
            setValue(readTyped(text))
          }}
          onBlur={() => {
            const typed = draft === null ? null : readTyped(draft)
            setDraft(null)
            if (numeric && typed !== null && clamp(typed) !== typed) {
              setValue(clamp(typed))
            }
          }}
          onKeyDown={(event) => {
            if (
              numeric &&
              decision === null &&
              (event.key === 'ArrowUp' || event.key === 'ArrowDown')
            ) {
              event.preventDefault()
              nudge((event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1))
            }
          }}
        />
        {unit ? <span className="shrink-0 text-xs text-chat-foreground-faint">{unit}</span> : null}
      </div>
    </div>
  )
}
