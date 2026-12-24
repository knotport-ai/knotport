import { Slider } from '@/components/ui/slider'
import {
  KP_UI_SLIDER_MAX,
  KP_UI_SLIDER_MIN,
  KP_UI_SLIDER_STEP
} from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  kpUiBoundCell,
  readKpUiNumber,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { formatKpUiNumber } from '../../../../../shared/kp-ui/expression/kp-ui-number-format'
import { useKpUiBlockScope, useKpUiCell } from './kp-ui-block-context'

export function KpUiSlider({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words, decision } = useKpUiBlockScope()
  const [value, setValue] = useKpUiCell(node)
  const min = readKpUiNumber(node, 'min', KP_UI_SLIDER_MIN, scope)
  const step = readKpUiNumber(node, 'step', KP_UI_SLIDER_STEP, scope)
  const max = Math.max(min + step, readKpUiNumber(node, 'max', KP_UI_SLIDER_MAX, scope))
  const wanted = typeof value === 'boolean' || value === null ? Number.NaN : Number(value)
  const shown = Math.min(max, Math.max(min, Number.isFinite(wanted) ? wanted : min))
  const label = readKpUiText(node, 'label', scope, words) ?? kpUiBoundCell(node) ?? ''
  const printed =
    readKpUiText(node, 'show', scope, words) ??
    formatKpUiNumber(shown, readKpUiText(node, 'format', scope) ?? undefined)
  return (
    <div data-kp-ui="Slider" className="flex min-w-52 flex-1 flex-col gap-1.5">
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="min-w-0 text-xs text-chat-foreground-faint [overflow-wrap:anywhere]">
          {label}
        </span>
        <span className="shrink-0 font-medium tabular-nums text-chat-foreground-strong">
          {printed}
        </span>
      </div>
      <Slider
        tone="accent"
        value={[shown]}
        min={min}
        max={max}
        step={step}
        settled={decision !== null}
        thumbLabels={[label]}
        thumbValueLabels={[printed]}
        onValueChange={([next]) => {
          if (next !== undefined) {
            setValue(next)
          }
        }}
      />
    </div>
  )
}
