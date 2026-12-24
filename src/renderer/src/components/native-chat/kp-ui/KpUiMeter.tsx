import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { KP_UI_DRAWING_TAGS } from '../../../../../shared/kp-ui/document/kp-ui-drawing-catalog'
import { readKpUiNumber, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { kpUiInk, kpUiPaintColor, readKpUiPaint } from './kp-ui-paint'

const { value: VALUE, max: MAX } = KP_UI_DRAWING_TAGS.Meter.props

/** A small scale is counted in steps, and any other is one bar. */
export function KpUiMeter({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  const max = readKpUiNumber(node, 'max', MAX, scope)
  const value = Math.min(max, readKpUiNumber(node, 'value', VALUE, scope))
  const color = kpUiPaintColor(readKpUiPaint(node, 'tone', scope) ?? 'accent')
  const steps = Number.isInteger(max) && max >= 2 && max <= 10 ? max : 1
  return (
    <div
      data-kp-ui="Meter"
      role="meter"
      aria-label={readKpUiText(node, 'label', scope, words) ?? undefined}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className="flex min-w-0 shrink-0 gap-1"
      style={steps > 1 ? { width: `${steps * 1.05}rem` } : undefined}
    >
      {Array.from({ length: steps }, (_, step) => {
        const filled = Math.min(1, Math.max(0, (value / max) * steps - step))
        return (
          <span
            key={step}
            className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full"
            style={{ background: kpUiInk(10) }}
          >
            <span
              className="block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${filled * 100}%`, background: color }}
            />
          </span>
        )
      })}
    </div>
  )
}
