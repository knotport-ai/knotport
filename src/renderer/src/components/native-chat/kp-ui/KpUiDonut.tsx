import { cn } from '@/lib/class-names'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { kpUiBoundCell, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { readKpUiDonut } from '../../../../../shared/kp-ui/figures/kp-ui-donut'
import { useKpUiBlockScope, useKpUiPick } from './kp-ui-block-context'
import { kpUiInk, kpUiPaintColor } from './kp-ui-paint'

const RADIUS = 62
const AROUND = 2 * Math.PI * RADIUS
/** One hue that steps back, so size is read before colour. */
const STEPS = [100, 66, 44, 28].map(
  (percent) => `color-mix(in srgb, var(--color-theme-accent) ${percent}%, var(--chat-canvas))`
)

export function KpUiDonut({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words, decision } = useKpUiBlockScope()
  const [pickedId, pick] = useKpUiPick(node)
  const parts = readKpUiDonut(node, scope)
  const picked = parts.find(({ id }) => id === pickedId) ?? null
  const largest = parts.reduce<(typeof parts)[number] | null>(
    (best, part) => (best === null || part.share > best.share ? part : best),
    null
  )
  const shown = picked ?? largest
  const percent = (share: number): string => `${Math.round(share * 100)}%`
  const center = readKpUiText(node, 'center', scope, words) ?? percent(shown?.share ?? 0)
  const sub = readKpUiText(node, 'sub', scope, words) ?? shown?.label
  const color = (index: number): string => {
    const part = parts[index]
    if (picked && part !== picked) {
      return kpUiInk(16)
    }
    return part?.tone && !picked
      ? kpUiPaintColor(part.tone)
      : ((picked ? STEPS[0] : STEPS[index]) ?? kpUiInk(18))
  }
  const starts = parts.map((_, index) =>
    parts.slice(0, index).reduce((sum, { share }) => sum + share, 0)
  )
  return (
    <div data-kp-ui="Donut" className="@container min-w-0">
      <div className="grid min-w-0 grid-cols-1 items-center gap-x-6 gap-y-3 @sm:grid-cols-[10rem_minmax(0,1fr)]">
        <svg
          viewBox="0 0 160 160"
          role="img"
          aria-label={readKpUiText(node, 'label', scope, words) ?? `${sub ?? ''} ${center}`}
          className="mx-auto block w-40 tabular-nums"
        >
          <g transform="rotate(-90 80 80)">
            {parts.map((part, index) => (
              <circle
                key={part.id}
                cx="80"
                cy="80"
                r={RADIUS}
                fill="none"
                stroke={color(index)}
                strokeWidth={part === picked ? 20 : 15}
                strokeDasharray={`${Math.max(0, part.share * AROUND - 2.5)} ${AROUND}`}
                strokeDashoffset={-(starts[index] ?? 0) * AROUND}
                className="transition-[stroke-width,stroke] duration-250 motion-reduce:transition-none"
              />
            ))}
          </g>
          <text
            x="80"
            y="82"
            textAnchor="middle"
            fontSize="18"
            fontWeight="600"
            fill="var(--chat-foreground-strong)"
          >
            {center}
          </text>
          <text
            x="80"
            y="100"
            textAnchor="middle"
            fontSize="10.5"
            fill="var(--chat-foreground-faint)"
          >
            {sub}
          </text>
        </svg>
        <div className="flex min-w-0 flex-col">
          {parts.map((part, index) => (
            <button
              key={part.id}
              type="button"
              data-kp-ui-part={part.id}
              aria-pressed={kpUiBoundCell(node) === null ? undefined : part === picked}
              disabled={decision !== null}
              onClick={() => pick(part.id)}
              className={cn(
                'grid min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_3.5rem_2.5rem] @md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2.5rem] items-center gap-3 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-(--kp-lift) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                part === picked && 'bg-(--kp-wash) hover:bg-(--kp-wash)'
              )}
            >
              <span className="min-w-0 truncate">{part.label}</span>
              <span className="h-1.5 rounded-full bg-foreground/7">
                <span
                  className="block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
                  style={{ width: percent(part.share), background: color(index) }}
                />
              </span>
              <span className="text-right font-medium tabular-nums text-chat-foreground-strong">
                {percent(part.share)}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
